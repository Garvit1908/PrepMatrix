import React, { useState, useMemo } from 'react';
import {
  Terminal,
  AlertTriangle,
  ArrowRight,
  GitBranch,
  CheckCircle2,
  Radio
} from 'lucide-react';
import LiveVoiceInterview from './LiveVoiceInterview';

const MODE_OPTIONS = [
  { key: 'combined', label: 'Combined (Resume + GitHub)', desc: 'Grounded in both your resume & source code' },
  { key: 'github', label: 'GitHub Code-Based', desc: 'Deep dive into actual repo implementation' },
  { key: 'resume', label: 'Resume-Based', desc: 'Classic project & experience interview' }
];

export default function MockInterviewRoom({
  user,
  resumes = [],
  repositories = [],
  onRequireAuth,
  onOpenRepos
}) {
  const [targetRole, setTargetRole] = useState('Full Stack Engineer (Node.js & AI Systems)');
  const [selectedResumeId, setSelectedResumeId] = useState('');
  const [selectedRepoIds, setSelectedRepoIds] = useState([]);
  const [interviewMode, setInterviewMode] = useState('combined');
  const [difficulty, setDifficulty] = useState('medium');
  const [maxTurns, setMaxTurns] = useState(5);
  const [liveConfig, setLiveConfig] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const indexedRepos = useMemo(
    () => repositories.filter((r) => r.status === 'completed' || r.status === 'partial'),
    [repositories]
  );

  const effectiveResumeId = selectedResumeId || (resumes[0]?._id ?? '');
  const effectiveRepoIds = useMemo(() => {
    if (selectedRepoIds.length > 0) {
      return selectedRepoIds.filter((id) => indexedRepos.some((r) => r._id === id));
    }
    if (interviewMode !== 'resume' && indexedRepos.length > 0) {
      return [indexedRepos[0]._id];
    }
    return [];
  }, [selectedRepoIds, indexedRepos, interviewMode]);

  const toggleRepo = (id) => {
    setSelectedRepoIds((prev) => {
      const base = prev.length > 0 ? prev : effectiveRepoIds;
      return base.includes(id) ? base.filter((item) => item !== id) : [...base, id];
    });
  };

  const handleStartInterview = () => {
    if (!user) {
      if (onRequireAuth) onRequireAuth();
      return;
    }
    if (interviewMode === 'github' && effectiveRepoIds.length === 0) {
      setErrorMsg('Select at least one indexed GitHub repository for GitHub Code-Based mode.');
      return;
    }
    setErrorMsg('');
    setLiveConfig({
      resumeId: effectiveResumeId || null,
      repositoryIds: interviewMode === 'resume' ? [] : effectiveRepoIds,
      interviewMode,
      targetRole,
      difficulty,
      maxTurns
    });
  };

  return (
    <div style={{ padding: '2rem 0 5rem' }}>
      <div className="container">
        <div style={{ textAlign: 'center', marginBottom: '2.25rem' }}>
          <div className="badge badge-cyan" style={{ marginBottom: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <Radio size={12} /> REAL-TIME AI VOICE INTERVIEW
          </div>
          <h1 style={{ fontSize: 'clamp(1.9rem, 4vw, 2.9rem)', fontWeight: 800, letterSpacing: '-0.02em', marginBottom: '0.55rem' }}>
            Live Technical Mock Interview
          </h1>
          <p style={{ color: '#94a3b8', maxWidth: '660px', margin: '0 auto', fontSize: '0.98rem', lineHeight: 1.6 }}>
            Real-time, full-duplex voice conversation grounded in your resume and GitHub source code — interrupt naturally anytime, with deterministic 40/25/20/15 scoring when your call ends.
          </p>
        </div>

        {errorMsg && (
          <div style={{
            maxWidth: '860px',
            margin: '0 auto 1.5rem',
            background: 'rgba(244, 63, 94, 0.14)',
            border: '1px solid rgba(244, 63, 94, 0.4)',
            color: '#fca5a5',
            padding: '0.85rem 1.25rem',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.9rem'
          }}>
            <AlertTriangle size={18} />
            <span>{errorMsg}</span>
          </div>
        )}

        {liveConfig ? (
          <LiveVoiceInterview
            config={liveConfig}
            onExit={() => setLiveConfig(null)}
          />
        ) : (
          <div className="glass-card" style={{ maxWidth: '860px', margin: '0 auto' }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Terminal size={20} color="#38bdf8" /> Configure Live Voice Session
            </h2>

            {/* Interview Mode Selector */}
            <div style={{ marginBottom: '1.4rem' }}>
              <label style={{ fontSize: '0.82rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.55rem' }}>
                Interview Context Mode
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
                {MODE_OPTIONS.map((opt) => {
                  const active = interviewMode === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setInterviewMode(opt.key)}
                      style={{
                        textAlign: 'left',
                        padding: '0.9rem 1rem',
                        borderRadius: '10px',
                        cursor: 'pointer',
                        background: active ? 'rgba(99, 102, 241, 0.16)' : 'rgba(15, 23, 42, 0.65)',
                        border: active ? '1px solid rgba(99, 102, 241, 0.65)' : '1px solid rgba(148, 163, 184, 0.16)',
                        color: '#f8fafc',
                        transition: 'all 0.2s ease'
                      }}
                    >
                      <div style={{ fontSize: '0.88rem', fontWeight: 700, marginBottom: '0.2rem' }}>{opt.label}</div>
                      <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.4rem' }}>
              <div>
                <label style={{ fontSize: '0.82rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.4rem' }}>
                  Target Role
                </label>
                <select value={targetRole} onChange={(e) => setTargetRole(e.target.value)} className="select-field">
                  <option value="Full Stack Engineer (Node.js & AI Systems)">Full Stack Engineer</option>
                  <option value="Senior Backend Engineer (Distributed Systems)">Backend Engineer</option>
                  <option value="Frontend Engineer (React & Performance)">Frontend Engineer</option>
                  <option value="GenAI & Agentic Systems Developer">GenAI Developer</option>
                  <option value="DevOps & Platform Infrastructure Engineer">DevOps / Platform</option>
                </select>
              </div>

              {interviewMode !== 'github' && (
                <div>
                  <label style={{ fontSize: '0.82rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.4rem' }}>
                    Resume Source
                  </label>
                  <select value={effectiveResumeId} onChange={(e) => setSelectedResumeId(e.target.value)} className="select-field">
                    {resumes.length > 0 ? (
                      resumes.map((r) => (
                        <option key={r._id} value={r._id}>
                          {r.filename}
                        </option>
                      ))
                    ) : (
                      <option value="">No resumes uploaded</option>
                    )}
                  </select>
                </div>
              )}

              <div>
                <label style={{ fontSize: '0.82rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.4rem' }}>
                  Difficulty
                </label>
                <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)} className="select-field">
                  <option value="easy">Easy (Core concepts)</option>
                  <option value="medium">Medium (Trade-offs & flow)</option>
                  <option value="hard">Hard (Scale, concurrency, edge cases)</option>
                </select>
              </div>

              <div>
                <label style={{ fontSize: '0.82rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.4rem' }}>
                  Target Questions
                </label>
                <select value={maxTurns} onChange={(e) => setMaxTurns(Number(e.target.value))} className="select-field">
                  <option value={3}>3 Questions</option>
                  <option value={5}>5 Questions</option>
                  <option value={7}>7 Questions</option>
                </select>
              </div>
            </div>

            {/* Repository Picker */}
            {interviewMode !== 'resume' && (
              <div style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <label style={{ fontSize: '0.82rem', color: '#cbd5e1', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <GitBranch size={14} color="#38bdf8" /> Select Indexed GitHub Repositories
                  </label>
                  {onOpenRepos && (
                    <button
                      type="button"
                      onClick={onOpenRepos}
                      style={{ background: 'none', border: 'none', color: '#38bdf8', fontSize: '0.78rem', cursor: 'pointer', fontWeight: 600 }}
                    >
                      Manage repositories →
                    </button>
                  )}
                </div>

                {indexedRepos.length === 0 ? (
                  <div style={{
                    padding: '1rem',
                    borderRadius: '10px',
                    background: 'rgba(15, 23, 42, 0.55)',
                    border: '1px dashed rgba(148, 163, 184, 0.3)',
                    fontSize: '0.84rem',
                    color: '#94a3b8'
                  }}>
                    No indexed repositories ready yet. Connect one in the Repositories tab (or switch to Resume-Based mode).
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                    {indexedRepos.map((repo) => {
                      const active = effectiveRepoIds.includes(repo._id);
                      return (
                        <button
                          key={repo._id}
                          type="button"
                          onClick={() => toggleRepo(repo._id)}
                          style={{
                            padding: '0.5rem 0.85rem',
                            borderRadius: '999px',
                            cursor: 'pointer',
                            fontSize: '0.8rem',
                            fontFamily: 'JetBrains Mono',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                            background: active ? 'rgba(56, 189, 248, 0.18)' : 'rgba(15, 23, 42, 0.7)',
                            border: active ? '1px solid rgba(56, 189, 248, 0.65)' : '1px solid rgba(148, 163, 184, 0.2)',
                            color: active ? '#e0f2fe' : '#cbd5e1'
                          }}
                        >
                          <CheckCircle2 size={13} color={active ? '#38bdf8' : '#475569'} />
                          {repo.owner}/{repo.name}
                          {repo.status === 'partial' && (
                            <span style={{ fontSize: '0.68rem', color: '#fb923c' }}>(partial)</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleStartInterview}
              className="btn btn-primary"
              style={{ width: '100%', padding: '0.9rem', fontSize: '1rem' }}
            >
              <Radio size={18} /> Start Real-Time Voice Interview <ArrowRight size={18} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
