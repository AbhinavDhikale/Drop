import { io, Socket } from "socket.io-client";
import { v4 as uuidv4 } from "uuid";

export type ConnectionState = "disconnected" | "waiting" | "connecting" | "connected" | "transferring" | "complete" | "error";

export interface FileMeta {
  fileName: string;
  fileSize: number;
  mimeType: string;
}

export class P2PConnection {
  private socket: Socket;
  private peerConnection: RTCPeerConnection | null = null;
  private dataChannel: RTCDataChannel | null = null;
  
  public roomId: string | null = null;
  public deviceId: string;
  public deviceName: string;
  private role: "host" | "client" | null = null;
  private targetPeerId: string | null = null;
  public targetDeviceName: string | null = null;

  // File Transfer State (Receiving)
  private incomingFileMeta: FileMeta | null = null;
  private receiveBuffer: Blob[] = [];
  private receivedBytes: number = 0;

  // Callbacks
  public onStateChange: (state: ConnectionState) => void = () => {};
  public onError: (err: string) => void = () => {};
  public onPeerIdentity: (name: string) => void = () => {};
  public onFileMeta: (meta: FileMeta, accept: () => void, reject: () => void) => void = () => {};
  public onProgress: (loaded: number, total: number) => void = () => {};
  public onFileComplete: (blob: Blob, meta: FileMeta) => void = () => {};

  constructor() {
    this.deviceId = uuidv4();
    const adjectives = ["Neon", "Quantum", "Cyber", "Nova", "Aero", "Pulse"];
    const nouns = ["Nexus", "Core", "Node", "Wave", "Sphere"];
    this.deviceName = `${adjectives[Math.floor(Math.random() * adjectives.length)]} ${nouns[Math.floor(Math.random() * nouns.length)]}`;
    this.socket = io({ autoConnect: false });
    this.setupSocketListeners();
  }

  public connect() {
    if (!this.socket.connected) {
      this.socket.connect();
    }
  }

  public disconnect() {
    this.cleanupWebRTC();
    this.socket.disconnect();
    this.onStateChange("disconnected");
  }

  public generateRoomId(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  public host(roomId: string) {
    this.role = "host";
    this.roomId = roomId;
    this.socket.emit("join-room", roomId);
    this.onStateChange("waiting");
  }

  public join(roomId: string) {
    this.role = "client";
    this.roomId = roomId;
    this.onStateChange("connecting");
    this.socket.emit("join-room", roomId);
  }

  private setupSocketListeners() {
    this.socket.on("connect", () => {
      console.log("Socket connected");
    });

    this.socket.on("user-joined", async (peerId: string) => {
      console.log("User joined:", peerId);
      this.targetPeerId = peerId;
      
      // Host initiates WebRTC connection
      if (this.role === "host") {
        this.onStateChange("connecting");
        await this.initWebRTC();
        const offer = await this.peerConnection!.createOffer();
        await this.peerConnection!.setLocalDescription(offer);
        this.socket.emit("offer", { target: peerId, offer });
      }
    });

    this.socket.on("offer", async (data: { offer: RTCSessionDescriptionInit, sender: string }) => {
      console.log("Received offer", data);
      this.targetPeerId = data.sender;
      await this.initWebRTC();
      await this.peerConnection!.setRemoteDescription(new RTCSessionDescription(data.offer));
      const answer = await this.peerConnection!.createAnswer();
      await this.peerConnection!.setLocalDescription(answer);
      this.socket.emit("answer", { target: data.sender, answer });
    });

    this.socket.on("answer", async (data: { answer: RTCSessionDescriptionInit }) => {
      console.log("Received answer", data);
      await this.peerConnection!.setRemoteDescription(new RTCSessionDescription(data.answer));
    });

    this.socket.on("ice-candidate", async (data: { candidate: RTCIceCandidateInit }) => {
      if (this.peerConnection) {
        try {
          await this.peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (e) {
          console.error("Error adding ice candidate", e);
        }
      }
    });
    
    this.socket.on("reject", () => {
      this.onError("Connection rejected by peer.");
      this.disconnect();
    });
  }

  private async initWebRTC() {
    const configuration = {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:global.stun.twilio.com:3478" } // Backup STUN
      ]
    };

    this.peerConnection = new RTCPeerConnection(configuration);

    this.peerConnection.onicecandidate = (event) => {
      if (event.candidate && this.targetPeerId) {
        this.socket.emit("ice-candidate", {
          target: this.targetPeerId,
          candidate: event.candidate
        });
      }
    };

    this.peerConnection.onconnectionstatechange = () => {
      console.log("WebRTC State:", this.peerConnection?.connectionState);
      if (this.peerConnection?.connectionState === "connected") {
        this.onStateChange("connected");
      } else if (this.peerConnection?.connectionState === "disconnected" || this.peerConnection?.connectionState === "failed") {
        this.onError("Connection lost.");
        this.onStateChange("disconnected");
      }
    };

    // Host creates data channel
    if (this.role === "host") {
      this.dataChannel = this.peerConnection.createDataChannel("fileTransfer", {
        ordered: true
      });
      this.setupDataChannel();
    } else {
      // Client waits for data channel
      this.peerConnection.ondatachannel = (event) => {
        this.dataChannel = event.channel;
        this.setupDataChannel();
      };
    }
  }

  private setupDataChannel() {
    if (!this.dataChannel) return;
    
    // Support large files by treating it as binary
    this.dataChannel.binaryType = "arraybuffer";

    this.dataChannel.onopen = () => {
      console.log("Data channel open");
      // Send identity immediately
      this.dataChannel?.send(JSON.stringify({ type: "identity", deviceName: this.deviceName }));
      this.onStateChange("connected");
    };

    this.dataChannel.onclose = () => {
      console.log("Data channel closed");
    };

    this.dataChannel.onmessage = (event) => {
      if (typeof event.data === "string") {
        // Parse control messages
        try {
          const msg = JSON.parse(event.data);
          this.handleControlMessage(msg);
        } catch (e) {
          console.error("Invalid control message", e);
        }
      } else if (event.data instanceof ArrayBuffer) {
        this.handleBinaryChunk(event.data);
      }
    };
  }

  private handleControlMessage(msg: any) {
    if (msg.type === "identity") {
      this.targetDeviceName = msg.deviceName;
      this.onPeerIdentity(msg.deviceName);
    } else if (msg.type === "meta") {
      this.incomingFileMeta = msg.meta;
      this.receiveBuffer = [];
      this.receivedBytes = 0;
      
      this.onFileMeta(
        msg.meta,
        () => {
          this.dataChannel?.send(JSON.stringify({ type: "accept" }));
          this.onStateChange("transferring");
        },
        () => {
          this.dataChannel?.send(JSON.stringify({ type: "reject" }));
          this.onStateChange("connected"); // Back to ready
        }
      );
    } else if (msg.type === "accept") {
      // Receiver accepted file, we can start pumping data.
      this.onStateChange("transferring");
      this.pumpFileData();
    } else if (msg.type === "reject") {
      this.onError("Peer rejected the file.");
      this.onStateChange("connected");
    } else if (msg.type === "complete") {
      this.onStateChange("complete");
    } else if (msg.type === "cancel") {
      this.onError("Transfer cancelled by peer.");
      this.onStateChange("connected");
    }
  }

  private handleBinaryChunk(chunk: ArrayBuffer) {
    if (!this.incomingFileMeta) return;

    this.receiveBuffer.push(new Blob([chunk]));
    this.receivedBytes += chunk.byteLength;

    this.onProgress(this.receivedBytes, this.incomingFileMeta.fileSize);

    if (this.receivedBytes >= this.incomingFileMeta.fileSize) {
      // Done receiving!
      const finalBlob = new Blob(this.receiveBuffer, { type: this.incomingFileMeta.mimeType });
      // Clear buffer to free memory
      this.receiveBuffer = [];
      this.receivedBytes = 0;
      
      this.dataChannel?.send(JSON.stringify({ type: "complete" }));
      this.onStateChange("complete");
      this.onFileComplete(finalBlob, this.incomingFileMeta);
      this.incomingFileMeta = null;
    }
  }

  // File Sending State
  private fileToSend: File | null = null;
  
  public sendFile(file: File) {
    this.fileToSend = file;
    const meta: FileMeta = {
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || "application/octet-stream"
    };
    
    if (this.dataChannel?.readyState === "open") {
      this.dataChannel.send(JSON.stringify({ type: "meta", meta }));
    } else {
      this.onError("Data channel not open");
    }
  }

  private async pumpFileData() {
    if (!this.fileToSend || !this.dataChannel) return;

    const CHUNK_SIZE = 65536; // 64KB chunks
    const file = this.fileToSend;
    let offset = 0;
    
    // We send in a loop, but we must respect the data channel buffer limit
    // so we don't crash the browser.
    const bufferThreshold = 1024 * 1024; // 1MB

    const readAndSendNextChunk = () => {
      if (offset >= file.size) {
        // Done
        return;
      }

      if (this.dataChannel!.bufferedAmount > bufferThreshold) {
        // Buffer full, wait for it to drain
        // setTimeout is an easy way to yield back to event loop
        setTimeout(readAndSendNextChunk, 10);
        return;
      }

      const slice = file.slice(offset, offset + CHUNK_SIZE);
      const reader = new FileReader();
      
      reader.onload = (e) => {
        if (e.target?.result && this.dataChannel?.readyState === "open") {
          this.dataChannel.send(e.target.result as ArrayBuffer);
          offset += CHUNK_SIZE;
          this.onProgress(offset > file.size ? file.size : offset, file.size);
          readAndSendNextChunk();
        }
      };
      
      reader.readAsArrayBuffer(slice);
    };

    readAndSendNextChunk();
  }

  private cleanupWebRTC() {
    if (this.dataChannel) {
      this.dataChannel.close();
      this.dataChannel = null;
    }
    if (this.peerConnection) {
      this.peerConnection.close();
      this.peerConnection = null;
    }
  }
}

// Singleton helper, or user can instantiate it
export const p2p = new P2PConnection();
