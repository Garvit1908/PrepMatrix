import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  PhoneOff,
  Mic,
  MicOff,
  Loader2,
  Bot,
  User,
  FileCode2,
  ExternalLink,
  Award,
  RotateCcw,
  Send,
  Radio,
  AlertTriangle
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { authApi } from '../services/api';

function buildWsUrl() {
  const apiBase = (import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1').replace(/\/+$/, '');
  const origin = apiBase.replace(/\/api\/v1$/, '');
  const wsOrigin = origin.replace(/^http/i, 'ws');
  const token = localStorage.getItem('prepmatrix_token') || '';
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${wsOrigin}/ws/live-interview${qs}`;
}

function downsampleToInt16Base64(float32, inputRate, targetRate = 16000) {
  let samples = float32;
  if (inputRate !== targetRate) {
    const ratio = inputRate / targetRate;
    const newLen = Math.round(float32.length / ratio);
    samples = new Float32Array(newLen);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < newLen) {
      const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer && i < float32.length; i += 1) {
        accum += float32[i];
        count += 1;
      }
      samples[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult += 1;
      offsetBuffer = nextOffsetBuffer;
    }
  }
  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64Int16ToFloat32(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i += 1) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

export default function LiveVoiceInterview({
  config,
  onExit
}) {
  const [callState, setCallState] = useState('connecting'); // connecting | listening | speaking | scoring | completed | error
  const [statusMessage, setStatusMessage] = useState('Connecting to Gemini Live audio...');
  const [modelName, setModelName] = useState('');
  const [contextSource, setContextSource] = useState('');
  const [sourceRefs, setSourceRefs] = useState([]);
  const [muted, setMuted] = useState(false);
  const [level, setLevel] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  const [transcript, setTranscript] = useState([]);
  const [liveAiText, setLiveAiText] = useState('');
  const [liveUserText, setLiveUserText] = useState('');
  const [quickText, setQuickText] = useState('');

  const [finalReport, setFinalReport] = useState(null);
  const [completedTurns, setCompletedTurns] = useState([]);

  const wsRef = useRef(null);
  const micStreamRef = useRef(null);
  const captureCtxRef = useRef(null);
  const processorRef = useRef(null);
  const playbackCtxRef = useRef(null);
  const activeSourcesRef = useRef([]);
  const nextPlayTimeRef = useRef(0);
  const mutedRef = useRef(false);
  const scrollRef = useRef(null);

  const stopPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already ended
      }
    }
    activeSourcesRef.current = [];
    if (playbackCtxRef.current) {
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    }
  }, []);

  const cleanupMediaAndSocket = useCallback(() => {
    stopPlayback();
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;

    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }

    if (captureCtxRef.current) {
      captureCtxRef.current.close().catch(() => {});
      captureCtxRef.current = null;
    }

    if (playbackCtxRef.current) {
      playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  }, [stopPlayback]);

  const enqueueAudioChunk = useCallback((b64, mimeType = '') => {
    if (!playbackCtxRef.current) {
      const rateMatch = String(mimeType).match(/rate=(\d+)/i);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      playbackCtxRef.current = new AudioCtx({ sampleRate });
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    }

    const ctx = playbackCtxRef.current;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const float32 = base64Int16ToFloat32(b64);
    const buffer = ctx.createBuffer(1, float32.length, ctx.sampleRate);
    buffer.copyToChannel(float32, 0);

    // Lightweight visual amplitude pulse from AI voice
    let peak = 0;
    for (let i = 0; i < float32.length; i += 16) {
      const a = Math.abs(float32[i]);
      if (a > peak) peak = a;
    }
    setLevel(Math.min(1, peak * 1.8));
    setCallState('speaking');

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTimeRef.current);
    src.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.push(src);

    src.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((item) => item !== src);
      if (activeSourcesRef.current.length === 0) {
        setCallState((prev) => (prev === 'speaking' ? 'listening' : prev));
        setLevel(0);
      }
    };
  }, []);

  const startMicCapture = useCallback(async (ws) => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1
      }
    });
    micStreamRef.current = stream;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    captureCtxRef.current = ctx;

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    processorRef.current = processor;

    processor.onaudioprocess = (event) => {
      if (mutedRef.current || ws.readyState !== WebSocket.OPEN) return;
      const input = event.inputBuffer.getChannelData(0);

      // Update subtle live mic meter only while AI isn't actively playing
      if (activeSourcesRef.current.length === 0) {
        let sum = 0;
        for (let i = 0; i < input.length; i += 8) {
          sum += input[i] * input[i];
        }
        const rms = Math.sqrt(sum / Math.max(1, input.length / 8));
        setLevel(Math.min(1, rms * 5.5));
      }

      const b64 = downsampleToInt16Base64(input, ctx.sampleRate, 16000);
      ws.send(JSON.stringify({ type: 'audio', data: b64, mimeType: 'audio/pcm;rate=16000' }));
    };

    source.connect(processor);
    processor.connect(ctx.destination);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let ws = null;

    const connect = async () => {
      // Refresh session cookie first if 15m access token expired (and drop any stale localStorage token)
      try {
        await authApi.getMe();
      } catch {
        if (!cancelled) {
          setErrorMsg('Session expired. Please sign in again to start a live interview.');
          setCallState('error');
        }
        return;
      }
      if (cancelled) return;

      ws = new WebSocket(buildWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        ws.send(
          JSON.stringify({
            type: 'start',
            resumeId: config.resumeId || null,
            repositoryIds: config.repositoryIds || [],
            interviewMode: config.interviewMode,
            targetRole: config.targetRole,
            difficulty: config.difficulty,
            maxTurns: config.maxTurns
          })
        );
      };

      ws.onmessage = async (event) => {
        if (cancelled) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'status') {
          setStatusMessage(msg.message || '');
          if (msg.state === 'scoring') {
            setCallState('scoring');
          }
        } else if (msg.type === 'ready') {
          setModelName(msg.model || '');
          setContextSource(msg.contextSource || '');
          setSourceRefs(msg.sourceReferences || []);
          setCallState('listening');
          setStatusMessage('Connected — speak naturally, you can interrupt anytime.');
          try {
            await startMicCapture(ws);
          } catch {
            if (!cancelled) {
              setErrorMsg('Microphone permission denied or unavailable. Allow mic access (or use the text box below).');
            }
          }
        } else if (msg.type === 'sources') {
          setSourceRefs(msg.sourceReferences || []);
        } else if (msg.type === 'audio' && msg.data) {
          enqueueAudioChunk(msg.data, msg.mimeType);
        } else if (msg.type === 'interrupted') {
          stopPlayback();
          setLiveAiText('');
          setCallState('listening');
        } else if (msg.type === 'ai_transcript') {
          if (msg.final) {
            setLiveAiText('');
            setTranscript((prev) => [...prev, { role: 'ai', text: msg.text }]);
          } else {
            setLiveAiText(msg.text);
          }
        } else if (msg.type === 'user_transcript') {
          if (msg.final) {
            setLiveUserText('');
            setTranscript((prev) => [...prev, { role: 'user', text: msg.text }]);
          } else {
            setLiveUserText(msg.text);
          }
        } else if (msg.type === 'turn_complete') {
          setStatusMessage('Your turn — speak naturally.');
        } else if (msg.type === 'report') {
          cleanupMediaAndSocket();
          setFinalReport(msg.finalReport || null);
          setCompletedTurns(msg.turns || []);
          setCallState('completed');
          setStatusMessage(msg.message || 'Live interview completed.');
          if ((msg.finalReport?.averageScore || 0) >= 70) {
            confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
          }
        } else if (msg.type === 'error') {
          setErrorMsg(msg.message || 'Live voice connection failed.');
          setCallState('error');
        }
      };

      ws.onerror = () => {
        if (cancelled) return;
        setErrorMsg('Could not connect to the Live Voice WebSocket server. Ensure backend is running.');
        setCallState('error');
      };

      ws.onclose = (event) => {
        if (cancelled) return;
        if (event.code !== 1000 && event.code !== 1005) {
          setCallState((prev) => (prev === 'completed' || prev === 'scoring' ? prev : 'error'));
          setStatusMessage((prev) => prev || 'Live connection closed.');
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      cleanupMediaAndSocket();
    };
  }, [config, startMicCapture, enqueueAudioChunk, stopPlayback, cleanupMediaAndSocket]);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript, liveAiText, liveUserText]);

  const toggleMute = () => {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    if (next) setLevel(0);
  };

  const handleEndAndScore = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      stopPlayback();
      setCallState('scoring');
      setStatusMessage('Scoring your live interview using the 40/25/20/15 rubric...');
      wsRef.current.send(JSON.stringify({ type: 'end' }));
    } else {
      cleanupMediaAndSocket();
      onExit();
    }
  };

  const handleSendQuickText = (e) => {
    e.preventDefault();
    const text = quickText.trim();
    if (!text || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    stopPlayback();
    wsRef.current.send(JSON.stringify({ type: 'text', text }));
    setQuickText('');
  };

  const getScoreColor = (score) => {
    if (score >= 75) return 'var(--emerald)';
    if (score >= 50) return 'var(--amber)';
    return 'var(--rose)';
  };

  const orbScale = 1 + level * 0.28;
  const orbColor =
    callState === 'speaking'
      ? 'radial-gradient(circle at 35% 35%, #38bdf8, #4f46e5 65%, #1e1b4b)'
      : callState === 'listening' && !muted
      ? 'radial-gradient(circle at 35% 35%, #34d399, #0284c7 65%, #0f172a)'
      : callState === 'scoring'
      ? 'radial-gradient(circle at 35% 35%, #fbbf24, #6366f1 70%, #0f172a)'
      : 'radial-gradient(circle at 35% 35%, #475569, #1e293b 70%, #0f172a)';

  return (
    <div style={{ maxWidth: '940px', margin: '0 auto' }}>
      {/* Top Bar */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: '1.25rem',
        padding: '0.85rem 1.25rem',
        background: 'rgba(13, 22, 41, 0.8)',
        borderRadius: '12px',
        border: '1px solid rgba(56, 189, 248, 0.28)',
        flexWrap: 'wrap',
        gap: '0.75rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <span className="badge badge-cyan" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <Radio size={12} /> LIVE AUDIO
          </span>
          {modelName && <span className="badge badge-indigo">{modelName}</span>}
          {contextSource && (
            <span className={`badge ${contextSource === 'unavailable' ? 'badge-orange' : 'badge-emerald'}`}>
              {contextSource === 'unavailable' ? 'no context' : contextSource.replace('_', ' ')}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            cleanupMediaAndSocket();
            onExit();
          }}
          className="btn btn-secondary"
          style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem' }}
        >
          <RotateCcw size={14} /> Exit
        </button>
      </div>

      {errorMsg && (
        <div style={{
          marginBottom: '1.25rem',
          background: 'rgba(244, 63, 94, 0.14)',
          border: '1px solid rgba(244, 63, 94, 0.4)',
          color: '#fca5a5',
          padding: '0.8rem 1.15rem',
          borderRadius: '10px',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          fontSize: '0.88rem'
        }}>
          <AlertTriangle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Active Voice Call Stage */}
      {callState !== 'completed' && (
        <div className="glass-card" style={{ padding: '2rem', marginBottom: '1.5rem' }}>
          {/* Reactive Voice Orb */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '1.75rem' }}>
            <div style={{ position: 'relative', width: '132px', height: '132px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1.1rem' }}>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: '50%',
                  background: orbColor,
                  opacity: 0.25 + level * 0.35,
                  filter: 'blur(18px)',
                  transform: `scale(${orbScale * 1.15})`,
                  transition: 'transform 0.08s ease-out, opacity 0.12s ease-out'
                }}
              />
              <div
                style={{
                  width: '108px',
                  height: '108px',
                  borderRadius: '50%',
                  background: orbColor,
                  boxShadow: '0 0 40px rgba(56, 189, 248, 0.35)',
                  transform: `scale(${orbScale})`,
                  transition: 'transform 0.08s ease-out',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 1
                }}
              >
                {callState === 'connecting' || callState === 'scoring' ? (
                  <Loader2 size={32} color="#fff" className="animate-spin" />
                ) : callState === 'speaking' ? (
                  <Bot size={36} color="#fff" />
                ) : muted ? (
                  <MicOff size={32} color="#e2e8f0" />
                ) : (
                  <Mic size={36} color="#fff" />
                )}
              </div>
            </div>

            <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#fff', marginBottom: '0.25rem' }}>
              {callState === 'connecting' && 'Starting Live Interview...'}
              {callState === 'speaking' && 'AI Interviewer is Speaking'}
              {callState === 'listening' && (muted ? 'Microphone Muted' : 'Listening to You...')}
              {callState === 'scoring' && 'Scoring Your Interview...'}
              {callState === 'error' && 'Connection Issue'}
            </div>
            <div style={{ fontSize: '0.84rem', color: '#94a3b8', textAlign: 'center', maxWidth: '500px' }}>
              {statusMessage}
            </div>

            {/* Call Controls */}
            <div style={{ display: 'flex', gap: '0.85rem', marginTop: '1.35rem', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={toggleMute}
                disabled={callState === 'scoring' || callState === 'connecting'}
                className="btn btn-secondary"
                style={{
                  padding: '0.65rem 1.25rem',
                  borderColor: muted ? 'rgba(245, 158, 11, 0.5)' : 'rgba(56, 189, 248, 0.4)',
                  color: muted ? '#fde68a' : '#e0f2fe'
                }}
              >
                {muted ? <><MicOff size={16} /> Unmute Mic</> : <><Mic size={16} /> Mute Mic</>}
              </button>

              <button
                type="button"
                onClick={handleEndAndScore}
                disabled={callState === 'scoring'}
                className="btn"
                style={{
                  padding: '0.65rem 1.35rem',
                  background: 'rgba(244, 63, 94, 0.2)',
                  border: '1px solid rgba(244, 63, 94, 0.55)',
                  color: '#fecdd3'
                }}
              >
                <PhoneOff size={16} /> End Call &amp; Score
              </button>
            </div>
          </div>

          {/* Live Cited Source Files */}
          {sourceRefs.length > 0 && (
            <div style={{ marginBottom: '1.25rem', display: 'flex', flexWrap: 'wrap', gap: '0.4rem', justifyContent: 'center' }}>
              {sourceRefs.slice(0, 6).map((sf, idx) => {
                const label = `${sf.filePath}${sf.startLine ? `:${sf.startLine}-${sf.endLine}` : ''}`;
                const safeUrl = typeof sf.url === 'string' && sf.url.startsWith('https://github.com/') ? sf.url : '';
                const style = {
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  fontSize: '0.72rem',
                  fontFamily: 'JetBrains Mono',
                  color: '#93c5fd',
                  background: 'rgba(56, 189, 248, 0.08)',
                  border: '1px solid rgba(56, 189, 248, 0.22)',
                  padding: '0.2rem 0.55rem',
                  borderRadius: '6px',
                  textDecoration: 'none'
                };
                return safeUrl ? (
                  <a key={idx} href={safeUrl} target="_blank" rel="noopener noreferrer" style={style}>
                    <FileCode2 size={12} /> {label} <ExternalLink size={10} />
                  </a>
                ) : (
                  <span key={idx} style={style}>
                    <FileCode2 size={12} /> {label}
                  </span>
                );
              })}
            </div>
          )}

          {/* Live Transcript */}
          <div style={{
            maxHeight: '280px',
            overflowY: 'auto',
            background: 'rgba(4, 6, 10, 0.65)',
            border: '1px solid rgba(148, 163, 184, 0.14)',
            borderRadius: '10px',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
            marginBottom: '1rem'
          }}>
            {transcript.length === 0 && !liveAiText && !liveUserText && (
              <div style={{ fontSize: '0.84rem', color: '#64748b', textAlign: 'center', padding: '1.25rem 0' }}>
                Live transcript will appear here as you and the AI speak...
              </div>
            )}
            {transcript.map((entry, idx) => (
              <div key={idx} style={{ display: 'flex', gap: '0.6rem', justifyContent: entry.role === 'user' ? 'flex-end' : 'flex-start' }}>
                <div style={{
                  maxWidth: '82%',
                  padding: '0.6rem 0.9rem',
                  borderRadius: '10px',
                  fontSize: '0.88rem',
                  lineHeight: 1.5,
                  background: entry.role === 'user' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(30, 41, 59, 0.78)',
                  border: entry.role === 'user' ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid rgba(148, 163, 184, 0.18)',
                  color: '#f1f5f9'
                }}>
                  <div style={{ fontSize: '0.66rem', fontWeight: 700, textTransform: 'uppercase', color: entry.role === 'user' ? '#7dd3fc' : '#a5b4fc', marginBottom: '0.15rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    {entry.role === 'user' ? <><User size={10} /> You</> : <><Bot size={10} /> Interviewer</>}
                  </div>
                  {entry.text}
                </div>
              </div>
            ))}
            {liveAiText && (
              <div style={{ fontSize: '0.88rem', color: '#e2e8f0', fontStyle: 'italic' }}>
                <strong style={{ color: '#a5b4fc' }}>Interviewer:</strong> {liveAiText}
              </div>
            )}
            {liveUserText && (
              <div style={{ fontSize: '0.88rem', color: '#bae6fd', textAlign: 'right', fontStyle: 'italic' }}>
                <strong style={{ color: '#7dd3fc' }}>You:</strong> {liveUserText}
              </div>
            )}
            <div ref={scrollRef} />
          </div>

          {/* Optional text message mid-call (e.g. paste a snippet or fallback without mic) */}
          <form onSubmit={handleSendQuickText} style={{ display: 'flex', gap: '0.6rem' }}>
            <input
              type="text"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              disabled={callState === 'scoring' || callState === 'connecting'}
              placeholder="Optional: type a quick reply or paste a line of code..."
              className="input-field"
              style={{ padding: '0.6rem 0.9rem', fontSize: '0.86rem' }}
            />
            <button
              type="submit"
              disabled={!quickText.trim() || callState === 'scoring' || callState === 'connecting'}
              className="btn btn-primary"
              style={{ padding: '0.6rem 1.05rem', flexShrink: 0 }}
            >
              <Send size={15} />
            </button>
          </form>
        </div>
      )}

      {/* Completed Call Report */}
      {callState === 'completed' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div className="glass-card" style={{ textAlign: 'center', padding: '2.2rem 1.8rem', borderColor: 'rgba(16, 185, 129, 0.4)' }}>
            <h2 style={{ fontSize: '1.7rem', fontWeight: 800, color: '#fff', marginBottom: '0.5rem' }}>
              {finalReport ? 'Live Interview Completed' : 'Call Ended'}
            </h2>
            {finalReport ? (
              <>
                <span className="badge badge-emerald" style={{ fontSize: '0.86rem', padding: '0.35rem 1rem', marginBottom: '1.1rem' }}>
                  {finalReport.verdict}
                </span>
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: '0.5rem', marginBottom: '1.4rem' }}>
                  <span style={{ fontSize: '3.2rem', fontWeight: 900, fontFamily: 'JetBrains Mono', color: getScoreColor(finalReport.averageScore) }}>
                    {finalReport.averageScore}
                  </span>
                  <span style={{ fontSize: '1.1rem', color: '#94a3b8' }}>/ 100</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', textAlign: 'left', marginBottom: '1.5rem' }}>
                  <div style={{ background: 'rgba(15, 23, 42, 0.72)', padding: '1rem', borderRadius: '10px' }}>
                    <h4 style={{ fontSize: '0.78rem', color: '#34d399', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.45rem' }}>Strengths</h4>
                    <ul style={{ paddingLeft: '1.1rem', color: '#cbd5e1', fontSize: '0.84rem', lineHeight: 1.55 }}>
                      {(finalReport.keyStrengths || []).map((s, i) => <li key={i}>{s}</li>)}
                    </ul>
                  </div>
                  <div style={{ background: 'rgba(15, 23, 42, 0.72)', padding: '1rem', borderRadius: '10px' }}>
                    <h4 style={{ fontSize: '0.78rem', color: '#fb923c', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.45rem' }}>Areas to Prepare</h4>
                    <ul style={{ paddingLeft: '1.1rem', color: '#cbd5e1', fontSize: '0.84rem', lineHeight: 1.55 }}>
                      {(finalReport.areasForPreparation?.length ? finalReport.areasForPreparation : finalReport.priorityImprovements || []).map((tip, i) => <li key={i}>{tip}</li>)}
                    </ul>
                  </div>
                </div>
              </>
            ) : (
              <p style={{ color: '#94a3b8', fontSize: '0.92rem', marginBottom: '1.25rem' }}>{statusMessage}</p>
            )}
            <button onClick={onExit} className="btn btn-primary" style={{ padding: '0.75rem 1.85rem' }}>
              <RotateCcw size={16} /> Start Another Interview
            </button>
          </div>

          {completedTurns.length > 0 && (
            <div className="glass-card">
              <h3 style={{ fontSize: '1.1rem', fontWeight: 800, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Award size={18} color="#38bdf8" /> Turn-by-Turn Evaluation (40/25/20/15 Rubric)
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {completedTurns.map((t) => (
                  <div key={t.turnNumber} style={{ background: 'rgba(15, 23, 42, 0.7)', border: '1px solid rgba(148,163,184,0.16)', borderRadius: '10px', padding: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#38bdf8' }}>Q{t.turnNumber}</span>
                      <span style={{ fontFamily: 'JetBrains Mono', fontSize: '0.85rem', fontWeight: 700, color: t.evaluationStatus === 'incomplete' ? '#f59e0b' : getScoreColor(t.evaluation?.overallScore || 0) }}>
                        {t.evaluationStatus === 'incomplete' ? 'Incomplete' : `${t.evaluation?.overallScore ?? 0}/100`}
                      </span>
                    </div>
                    <p style={{ fontSize: '0.9rem', fontWeight: 600, color: '#f8fafc', marginBottom: '0.4rem' }}>{t.question}</p>
                    <p style={{ fontSize: '0.84rem', color: '#cbd5e1', marginBottom: '0.5rem' }}><strong>Your answer:</strong> {t.userAnswer}</p>
                    {t.evaluation?.idealAnswer && (
                      <div style={{ background: 'rgba(16,185,129,0.08)', borderLeft: '3px solid #10b981', padding: '0.6rem 0.85rem', borderRadius: '4px', fontSize: '0.82rem', color: '#d1fae5' }}>
                        <strong>Ideal answer:</strong> {t.evaluation.idealAnswer}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
