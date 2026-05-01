import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import { p2p, ConnectionState, FileMeta } from './lib/webrtc';
import { cn, formatBytes } from './lib/utils';
import { UploadCloud, DownloadCloud, Wifi, Smartphone, X, Check, File, ShieldCheck, ArrowRight, Activity, Moon, Settings, Zap, History, User } from 'lucide-react';

function vibrate(duration: number | number[] = 50) {
  if (typeof navigator !== 'undefined' && navigator.vibrate) {
    navigator.vibrate(duration as VibratePattern);
  }
}

export default function App() {
  const [state, setState] = useState<ConnectionState>("disconnected");
  const [roomId, setRoomId] = useState("");
  const [inputRoomId, setInputRoomId] = useState("");
  const [error, setError] = useState("");
  const [incomingMeta, setIncomingMeta] = useState<FileMeta | null>(null);
  
  // File Queue State
  const [fileQueue, setFileQueue] = useState<File[]>([]);
  const fileQueueRef = useRef<File[]>([]);
  const [currentFileIndex, setCurrentFileIndex] = useState(-1);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  
  const [isDragging, setIsDragging] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  
  // Device Identity
  const [deviceName, setDeviceName] = useState(p2p.deviceName);
  const [peerName, setPeerName] = useState<string | null>(null);
  const [privateMode, setPrivateMode] = useState(false);

  // Transfer History
  const [history, setHistory] = useState<{name: string, size: number, type: 'sent'|'received'}[]>([]);

  useEffect(() => {
    fileQueueRef.current = fileQueue;
  }, [fileQueue]);

  useEffect(() => {
    const hash = window.location.hash;
    if (hash && hash.includes("room=")) {
      const parts = hash.split("room=");
      if (parts.length > 1 && parts[1].length === 6) {
        const room = parts[1].toUpperCase();
        setInputRoomId(room);
        setTimeout(() => p2p.join(room), 500); // Slight delay for socket connection
      }
    }
  }, []);
  
  // Progress & Speed
  const [progress, setProgress] = useState(0);
  const [totalSize, setTotalSize] = useState(0);
  const [speed, setSpeed] = useState(0);
  
  const lastProgressRef = useRef<{ bytes: number, time: number }>({ bytes: 0, time: 0 });

  useEffect(() => {
    p2p.deviceName = deviceName;
  }, [deviceName]);

  // WebRTC Setup
  useEffect(() => {
    p2p.connect();

    p2p.onStateChange = (newState) => {
      setState(newState);
      if (newState === "disconnected") {
        setRoomId("");
        setProgress(0);
        setIncomingMeta(null);
        setFileQueue([]);
        setCurrentFileIndex(-1);
        setPeerName(null);
        Object.values(previewUrls).forEach(url => URL.revokeObjectURL(url));
        setPreviewUrls({});
      }
      if (newState === "complete") {
        vibrate([50, 100, 50]);
        // Auto-advance queue if we were sending
        setCurrentFileIndex(prev => {
          if (prev >= 0) {
            const nextIdx = prev + 1;
            if (nextIdx < fileQueueRef.current.length) {
              // Send next file immediately
              setTimeout(() => p2p.sendFile(fileQueueRef.current[nextIdx]), 200);
              return nextIdx;
            }
            // Done with queue
            return -1;
          }
          return prev;
        });
      } else if (newState === "connected") {
        vibrate(50);
      }
    };

    p2p.onPeerIdentity = (name) => {
      setPeerName(name);
    }

    p2p.onError = (err) => {
      setError(err);
      setTimeout(() => setError(""), 5000);
      vibrate([100, 50, 100]);
    };

    p2p.onFileMeta = (meta, accept, reject) => {
      vibrate(100);
      setIncomingMeta(meta);
      // Wait for user to accept via UI
      (window as any).__acceptFile = accept;
      (window as any).__rejectFile = reject;
    };

    p2p.onProgress = (loaded, total) => {
      setProgress(loaded);
      setTotalSize(total);
      
      const now = performance.now();
      const last = lastProgressRef.current;
      if (now - last.time > 500) {
        const diffBytes = loaded - last.bytes;
        const diffTime = (now - last.time) / 1000;
        setSpeed(diffBytes / diffTime);
        lastProgressRef.current = { bytes: loaded, time: now };
      }
    };

    p2p.onFileComplete = (blob, meta) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = meta.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSpeed(0);
      lastProgressRef.current = { bytes: 0, time: 0 };
      setHistory(prev => [{ name: meta.fileName, size: meta.fileSize, type: 'received' }, ...prev]);
    };

    return () => {
      p2p.disconnect();
    };
  }, []);

  useEffect(() => {
    let timeout: NodeJS.Timeout;
    if (state === "waiting" && roomId && privateMode) {
      timeout = setTimeout(() => {
        p2p.disconnect();
        setError("Private mode timeout. Room closed.");
        setPrivateMode(false);
      }, 60000);
    }
    return () => clearTimeout(timeout);
  }, [state, roomId, privateMode]);

  const handleReceive = () => {
    vibrate(30);
    const id = p2p.generateRoomId();
    setRoomId(id);
    p2p.host(id);
  };

  const handleSendInit = () => {
    vibrate(30);
    setState("waiting"); // Just locally swap UI state to show input
  };

  const handleJoin = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (inputRoomId.length !== 6) return;
    vibrate(30);
    p2p.join(inputRoomId.toUpperCase());
  };

  const handleFiles = (files: FileList | File[]) => {
    const newFiles = Array.from(files);
    setFileQueue(prev => [...prev, ...newFiles]);
    
    // Generate previews for new images
    const newPreviews = { ...previewUrls };
    newFiles.forEach(file => {
      if (file.type.startsWith('image/')) {
        newPreviews[file.name] = URL.createObjectURL(file);
      }
    });
    setPreviewUrls(newPreviews);
  };

  const onFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      vibrate(50);
      handleFiles(e.target.files);
    }
  };

  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const onDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      vibrate(50);
      handleFiles(e.dataTransfer.files);
    }
  };

  const handleConfirmSend = () => {
    if (fileQueue.length > 0) {
      vibrate(50);
      setCurrentFileIndex(0);
      p2p.sendFile(fileQueue[0]);
      setHistory(prev => [
        ...fileQueue.map(f => ({ name: f.name, size: f.size, type: 'sent' as const })),
        ...prev
      ]);
    }
  };

  const handleCancelSend = () => {
    setFileQueue([]);
    Object.values(previewUrls).forEach(url => URL.revokeObjectURL(url));
    setPreviewUrls({});
  };

  // UI Components
  const pct = totalSize > 0 ? (progress / totalSize) * 100 : 0;

  return (
    <div className="min-h-screen bg-[#050508] text-white overflow-hidden relative font-sans selection:bg-indigo-500/30">
      {/* Background Orbs */}
      <div className="absolute top-[-20%] left-[-10%] w-[50vw] h-[50vw] bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[-20%] right-[-10%] w-[50vw] h-[50vw] bg-fuchsia-600/10 rounded-full blur-[120px] pointer-events-none" />
      
      <main className="relative z-10 flex flex-col items-center justify-center min-h-screen p-4">
        
        {/* Header */}
        <div className="absolute top-8 left-8 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center backdrop-blur-md">
            <Activity className="w-5 h-5 text-indigo-400" />
          </div>
          <h1 className="text-xl font-medium tracking-tight text-white/90">Nexus Drop</h1>
        </div>

        <div className="absolute top-8 right-8 flex gap-3">
          <button onClick={() => setShowSettings(true)} className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center backdrop-blur-md transition-colors">
            <Settings className="w-5 h-5 text-white/60" />
          </button>
        </div>
        
        {/* Settings Modal */}
        <AnimatePresence>
          {showSettings && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setShowSettings(false)}
            >
              <motion.div 
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm bg-[#0a0a0f] border border-white/10 shadow-2xl rounded-3xl p-6 relative"
              >
                <div className="flex justify-between items-center mb-6">
                  <h2 className="text-xl font-medium">Settings</h2>
                  <button onClick={() => setShowSettings(false)} className="text-white/40 hover:text-white">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-6">
                  <div>
                    <label className="text-sm text-white/50 mb-2 block">Device Name</label>
                    <div className="relative">
                      <div className="absolute left-3 top-1/2 -translate-y-1/2">
                        <User className="w-4 h-4 text-white/40" />
                      </div>
                      <input 
                        type="text" 
                        value={deviceName}
                        onChange={(e) => setDeviceName(e.target.value)}
                        className="w-full bg-white/5 border border-white/10 rounded-xl py-3 pl-10 pr-4 text-white outline-none focus:border-indigo-500/50 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-4 rounded-xl bg-white/5 border border-white/10">
                    <div>
                      <h4 className="font-medium text-sm">Private Mode</h4>
                      <p className="text-xs text-white/50 mt-1">Hide device after 60 seconds</p>
                    </div>
                    <button 
                      onClick={() => setPrivateMode(!privateMode)}
                      className={cn("w-12 h-6 rounded-full transition-colors relative", privateMode ? "bg-indigo-500" : "bg-white/10")}
                    >
                      <motion.div 
                        layout
                        className={cn("w-4 h-4 bg-white rounded-full absolute top-1", privateMode ? "right-1" : "left-1")}
                      />
                    </button>
                  </div>
                  
                  {history.length > 0 && (
                    <div>
                      <h4 className="text-sm text-white/50 mb-3 flex items-center gap-2">
                        <History className="w-4 h-4" /> Transfer History
                      </h4>
                      <div className="max-h-40 overflow-y-auto space-y-2 pr-2 custom-scrollbar">
                        {history.map((h, i) => (
                          <div key={i} className="flex items-center justify-between bg-white/[0.02] p-3 rounded-lg border border-white/5">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={cn("w-2 h-2 rounded-full flex-shrink-0", h.type === 'sent' ? "bg-indigo-400" : "bg-green-400")} />
                              <span className="text-xs font-medium truncate">{h.name}</span>
                            </div>
                            <span className="text-xs text-white/40 flex-shrink-0">{formatBytes(h.size)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Error Toast */}
        <AnimatePresence>
          {error && (
            <motion.div 
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="absolute top-8 right-8 bg-red-500/10 border border-red-500/20 text-red-400 px-4 py-2 rounded-lg backdrop-blur-md text-sm font-medium"
            >
              {error}
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div 
          layout
          className="w-full max-w-md bg-white/[0.02] border border-white/[0.05] shadow-2xl rounded-3xl backdrop-blur-xl p-8 relative overflow-hidden"
        >
          {/* Top glow */}
          <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent" />

          {state === "disconnected" && (
            <motion.div 
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="flex flex-col gap-6"
            >
              <div className="text-center mb-4">
                <h2 className="text-2xl font-medium mb-2">Transfer Files</h2>
                <p className="text-sm text-white/50">Zero-trust encrypted peer-to-peer connection.</p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <button 
                  onClick={handleSendInit}
                  className="flex flex-col items-center justify-center gap-3 p-6 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/5 transition-all group"
                >
                  <div className="w-12 h-12 rounded-full bg-indigo-500/20 flex items-center justify-center group-hover:bg-indigo-500/30 transition-colors">
                    <UploadCloud className="w-6 h-6 text-indigo-400" />
                  </div>
                  <span className="font-medium">Send</span>
                </button>

                <button 
                  onClick={handleReceive}
                  className="flex flex-col items-center justify-center gap-3 p-6 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/5 transition-all group"
                >
                  <div className="w-12 h-12 rounded-full bg-fuchsia-500/20 flex items-center justify-center group-hover:bg-fuchsia-500/30 transition-colors">
                    <DownloadCloud className="w-6 h-6 text-fuchsia-400" />
                  </div>
                  <span className="font-medium">Receive</span>
                </button>
              </div>

              <div className="flex items-center justify-center gap-2 text-xs text-white/40 mt-4">
                <ShieldCheck className="w-4 h-4" />
                <span>End-to-End Encrypted via WebRTC</span>
              </div>
            </motion.div>
          )}

          {state === "waiting" && roomId && (
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}
              className="flex flex-col items-center text-center gap-8"
            >
               <div className="relative">
                 {/* Radar rings */}
                 <motion.div 
                   animate={{ scale: [1, 2], opacity: [0.5, 0] }} 
                   transition={{ duration: 2, repeat: Infinity, ease: "linear" }}
                   className="absolute inset-0 bg-fuchsia-500/20 rounded-full"
                 />
                 <div className="w-24 h-24 bg-white/5 rounded-full border border-white/10 flex items-center justify-center relative z-10 backdrop-blur-md">
                    <Wifi className="w-8 h-8 text-fuchsia-400 animate-pulse" />
                 </div>
               </div>

               <div>
                 <p className="text-sm text-white/60 mb-2">Waiting for connection...</p>
                 <div className="text-5xl font-mono tracking-widest text-white/90 drop-shadow-[0_0_15px_rgba(255,255,255,0.3)]">
                   {roomId}
                 </div>
               </div>

               <div className="p-4 bg-white/10 rounded-2xl border border-white/5 flex flex-col items-center">
                 <QRCodeSVG value={`${window.location.origin}/#room=${roomId}`} size={120} bgColor="transparent" fgColor="#fff" className="opacity-90" />
                 <span className="text-xs text-white/40 mt-3 font-mono">Scan or enter code to pair</span>
               </div>

               <button onClick={() => p2p.disconnect()} className="text-sm text-white/40 hover:text-white transition-colors">
                 Cancel
               </button>
            </motion.div>
          )}

          {state === "waiting" && !roomId && (
            <motion.form 
              onSubmit={handleJoin}
              initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}
              className="flex flex-col gap-6"
            >
              <div className="text-center">
                <div className="w-16 h-16 bg-white/5 rounded-full border border-white/10 flex items-center justify-center mx-auto mb-4">
                  <Smartphone className="w-6 h-6 text-indigo-400" />
                </div>
                <h3 className="text-xl font-medium">Connect to Device</h3>
                <p className="text-sm text-white/50 mt-1">Enter the 6-digit PIN from the receiver.</p>
              </div>

              <input 
                type="text" 
                maxLength={6}
                value={inputRoomId}
                onChange={e => setInputRoomId(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                placeholder="000000"
                className="w-full bg-black/40 border border-white/10 rounded-2xl text-center text-4xl font-mono tracking-widest py-6 text-white outline-none focus:border-indigo-500/50 transition-colors uppercase placeholder:text-white/10"
              />

              <button 
                type="submit"
                disabled={inputRoomId.length !== 6}
                className="w-full bg-white text-black font-medium py-4 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-white/90 transition-colors flex justify-center items-center gap-2"
              >
                Connect <ArrowRight className="w-4 h-4" />
              </button>
              
              <button type="button" onClick={() => setState("disconnected")} className="text-sm text-white/40 hover:text-white transition-colors">
                 Cancel
              </button>
            </motion.form>
          )}

          {state === "connecting" && (
            <motion.div className="flex flex-col items-center py-12 gap-6">
              <div className="w-16 h-16 border-2 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin" />
              <p className="font-mono text-sm tracking-widest text-indigo-400">NEGOTIATING HANDSHAKE...</p>
              
              <button onClick={() => p2p.disconnect()} className="text-sm text-white/40 hover:text-white transition-colors mt-4">
                 Cancel
              </button>
            </motion.div>
          )}

          {(state === "connected" && !incomingMeta) && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center gap-6">
               <div className="w-20 h-20 bg-green-500/20 rounded-full flex items-center justify-center mb-2">
                 <Check className="w-8 h-8 text-green-400" />
               </div>
               <div className="text-center">
                 <h3 className="text-xl font-medium">Connected</h3>
                 <p className="text-sm text-white/50 mt-1">
                   {peerName ? `Encrypted p2p with ${peerName}` : "P2P connection established securely."}
                 </p>
               </div>

               {fileQueue.length > 0 ? (
                 <div className="w-full flex flex-col items-center gap-4 border border-white/10 rounded-3xl p-6 bg-white/[0.02]">
                   
                   <div className="w-full max-h-48 overflow-y-auto pr-2 flex flex-col gap-3 custom-scrollbar">
                     {fileQueue.map((file, idx) => (
                       <div key={`${file.name}-${idx}`} className="flex items-center gap-3 p-3 bg-black/40 rounded-xl border border-white/5">
                         {previewUrls[file.name] ? (
                           <div className="w-12 h-12 rounded-lg bg-white/5 flex-shrink-0 overflow-hidden">
                             <img src={previewUrls[file.name]} alt="preview" className="w-full h-full object-cover" />
                           </div>
                         ) : (
                           <div className="w-12 h-12 rounded-lg bg-white/5 flex flex-shrink-0 items-center justify-center">
                             <File className="w-5 h-5 text-white/40" />
                           </div>
                         )}
                         <div className="flex-1 min-w-0">
                           <p className="text-sm font-medium truncate text-white/90">{file.name}</p>
                           <p className="text-xs text-white/40 mt-0.5">{formatBytes(file.size)}</p>
                         </div>
                       </div>
                     ))}
                   </div>
                   
                   <div className="grid grid-cols-2 gap-3 w-full mt-2">
                     <button onClick={handleCancelSend} className="py-2.5 bg-white/5 hover:bg-white/10 rounded-xl text-sm transition-colors border border-white/5">
                       Cancel
                     </button>
                     <button onClick={handleConfirmSend} className="py-2.5 bg-indigo-500 hover:bg-indigo-600 rounded-xl text-sm font-medium transition-colors shadow-lg shadow-indigo-500/20">
                       Send {fileQueue.length} {fileQueue.length === 1 ? 'File' : 'Files'}
                     </button>
                   </div>
                 </div>
               ) : (
                 <div 
                   className="w-full relative group"
                   onDragOver={onDragOver}
                   onDragLeave={onDragLeave}
                   onDrop={onDrop}
                 >
                   <input 
                     type="file" 
                     multiple
                     onChange={onFileSelect}
                     className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10" 
                   />
                   <div className={cn(
                     "border-2 border-dashed rounded-3xl p-10 flex flex-col items-center justify-center gap-4 transition-all",
                     isDragging 
                       ? "border-indigo-500 bg-indigo-500/10 scale-[1.02]" 
                       : "border-white/10 group-hover:border-indigo-500/50 group-hover:bg-indigo-500/5 group-hover:scale-[1.02]"
                   )}>
                     <div className={cn(
                       "w-16 h-16 rounded-full flex items-center justify-center transition-all",
                       isDragging ? "bg-indigo-500/20 text-indigo-400 scale-110" : "bg-white/5 text-white/60 group-hover:scale-110 group-hover:transition-transform"
                     )}>
                       <UploadCloud className="w-8 h-8" />
                     </div>
                     <div className="text-center">
                       <p className={cn("font-medium text-lg transition-colors", isDragging ? "text-indigo-400" : "text-white")}>
                         {isDragging ? "Drop File Here" : "Click or Drag File"}
                       </p>
                       <p className="text-xs text-white/40 mt-1">Direct encrypted transfer</p>
                     </div>
                   </div>
                 </div>
               )}
               
               <button onClick={() => p2p.disconnect()} className="text-sm text-red-400/80 hover:text-red-400 transition-colors mt-4">
                 Disconnect
               </button>
            </motion.div>
          )}

          {/* Incoming File Prompt */}
          {(state === "connected" && incomingMeta) && (
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-center gap-6 text-center">
              <div className="relative">
                <div className="w-16 h-16 bg-fuchsia-500/20 rounded-2xl flex items-center justify-center">
                  <File className="w-8 h-8 text-fuchsia-400" />
                </div>
                {incomingMeta.fileName.match(/\.(exe|sh|bat|app|dmg|apk)$/i) && (
                  <div className="absolute -top-2 -right-2 bg-red-500 rounded-full p-1 border-2 border-[#0a0a0f]">
                    <ShieldCheck className="w-4 h-4 text-white" />
                  </div>
                )}
              </div>
              <div>
                <h3 className="text-xl font-medium mb-1">Incoming File</h3>
                <p className="font-mono text-sm text-white/70 max-w-[250px] truncate mx-auto">{incomingMeta.fileName}</p>
                <p className="text-xs text-white/40 mt-2">{formatBytes(incomingMeta.fileSize)}</p>
                
                {incomingMeta.fileName.match(/\.(exe|sh|bat|app|dmg|apk)$/i) && (
                  <div className="mt-4 p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-xs text-red-400 text-left">
                    <strong className="block mb-1">Security Warning</strong>
                    This file type could be harmful. Only accept files from senders you trust completely.
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4 w-full mt-4">
                <button 
                  onClick={() => { (window as any).__rejectFile?.(); setIncomingMeta(null); }}
                  className="py-3 bg-white/5 rounded-xl text-white/60 hover:bg-red-500/20 hover:text-red-400 transition-colors"
                >
                  Reject
                </button>
                <button 
                  onClick={() => { (window as any).__acceptFile?.(); }}
                  className="py-3 bg-indigo-500 hover:bg-indigo-600 rounded-xl font-medium transition-colors"
                >
                  Accept
                </button>
              </div>
            </motion.div>
          )}

          {(state === "transferring" || state === "complete") && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center w-full">
               <div className="text-center mb-8 w-full">
                 <h3 className="text-lg font-medium mb-2">
                   {state === "complete" && currentFileIndex === -1 ? "Transfer Complete" : 
                    state === "complete" ? "Waiting..." : "Transferring..."}
                 </h3>
                 <p className="text-3xl font-mono font-light tracking-tight">{formatBytes(progress)} <span className="text-white/30 text-lg">/ {formatBytes(totalSize)}</span></p>
                 {state === "transferring" && speed > 0 && (
                   <p className="text-sm text-indigo-400 mt-2 font-mono flex items-center justify-center gap-2">
                     <Activity className="w-3 h-3" />
                     {formatBytes(speed)}/s
                   </p>
                 )}
               </div>

               <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden relative">
                 <motion.div 
                   className="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-indigo-500 to-fuchsia-500"
                   initial={{ width: "0%" }}
                   animate={{ width: `${pct}%` }}
                   transition={{ duration: 0.1 }}
                 />
               </div>

               <div className="flex justify-between w-full mt-3 text-xs text-white/40 font-mono">
                 <span>{pct.toFixed(1)}%</span>
                 {state === "transferring" && speed > 0 && totalSize > progress && (
                   <span>ETA: {Math.ceil((totalSize - progress) / speed)}s</span>
                 )}
               </div>

               {fileQueue.length > 1 && currentFileIndex >= 0 && (
                 <div className="w-full mt-8 pt-6 border-t border-white/10">
                   <p className="text-xs text-white/50 mb-3 uppercase tracking-wider font-medium">Queue ({currentFileIndex + 1}/{fileQueue.length})</p>
                   <div className="flex flex-col gap-2">
                     {fileQueue.map((f, i) => (
                       <div key={i} className={cn(
                         "flex items-center justify-between p-2 rounded-lg text-sm",
                         i === currentFileIndex ? "bg-indigo-500/10 border border-indigo-500/20" : 
                         i < currentFileIndex ? "opacity-50 line-through" : "opacity-70"
                       )}>
                         <span className="truncate pr-4">{f.name}</span>
                         <span className="text-xs font-mono">{formatBytes(f.size)}</span>
                       </div>
                     ))}
                   </div>
                 </div>
               )}

               {state === "complete" && currentFileIndex === -1 && (
                 <button 
                   onClick={() => {
                     setFileQueue([]);
                     setPreviewUrls({});
                     setState("connected");
                   }}
                   className="mt-10 px-8 py-3 bg-white/10 hover:bg-white/20 rounded-full transition-colors text-sm font-medium"
                 >
                   Send Another
                 </button>
               )}
            </motion.div>
          )}

        </motion.div>
      </main>
    </div>
  );
}

