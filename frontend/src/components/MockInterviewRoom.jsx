import React, { useState, useEffect } from 'react';
import {
  Terminal,
  Send,
  AlertTriangle,
  ArrowRight,
  Award,
  RotateCcw,
  Loader2,
  User,
  Bot,
  GitBranch,
  FileCode2,
  RefreshCw,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { interviewApi } from '../services/api';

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
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(false);
  const [retryingTurn, setRetryingTurn] = useState(null);
  const [targetRole, setTargetRole] = useState('Full Stack Engineer (Node.js & AI Systems)');
  const [selectedResumeId, setSelectedResumeId] = useState('');
  const [selectedRepoIds, setSelectedRepoIds] = useState([]);
  const [interviewMode, setInterviewMode] = useState('combined');
  const [difficulty, setDifficulty] = useState('medium');
  const [maxTurns, setMaxTurns] = useState(5);

  const [currentAnswer, setCurrentAnswer] = useState('');
  const [interviewHistory, setInterviewHistory] = useState([]);
  const [finalReport, setFinalReport] = useState(null);
  const [completedTurns, setCompletedTurns] = useState([]);
  const [expandedSnippet, setExpandedSnippet] = useState({});
  const [errorMsg, setErrorMsg] = useState('');

  const indexedRepos = repositories.filter((r) => r.status === 'completed');

  useEffect(() => {
    if (resumes.length > 0 && !selectedResumeId) {
      setSelectedResumeId(resumes[0]._id);
    }
  }, [resumes, selectedResumeId]);

  useEffect(() => {
    if (indexedRepos.length > 0 && selectedRepoIds.length === 0 && interviewMode !== 'resume') {
      setSelectedRepoIds([indexedRepos[0]._id]);
    }
  }, [indexedRepos.length]);

  useEffect(() => {
    if (!user) {
      setSession(null);
      setInterviewHistory([]);
      setFinalReport(null);
      setCompletedTurns([]);
      setSelectedResumeId('');
      setSelectedRepoIds([]);
      setCurrentAnswer('');
      setErrorMsg('');
    }
  }, [user]);

  const toggleRepo = (id) => {
    setSelectedRepoIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const fireCelebration = () => {
    confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
  };

  const handleStartInterview = async () => {
    if (!user) {
      onRequireAuth && onRequireAuth();
      return;
    }
    if (interviewMode === 'github' && selectedRepoIds.length === 0) {
      setErrorMsg('Select at least one indexed GitHub repository for GitHub Code-Based mode.');
      return;
    }
    setErrorMsg('');
    setLoading(true);
    try {
      const payload = {
        resumeId: selectedResumeId || undefined,
        repositoryIds: interviewMode === 'resume' ? [] : selectedRepoIds,
        interviewMode,
        targetRole,
        difficulty,
        maxTurns
      };
      const res = await interviewApi.startInterview(payload);
      if (res.data?.success) {
        const s = res.data.session;
        setSession(s);
        setInterviewHistory([
          {
            type: 'ai',
            turn: 1,
            question: s.question,
            topicOrProject: s.topicOrProject,
            contextSource: s.contextSource,
            difficulty: s.difficulty,
            sourceFiles: s.sourceFiles || []
          }
        ]);
        setFinalReport(null);
        setCompletedTurns([]);
        setCurrentAnswer('');
      }
    } catch (err) {
      setErrorMsg(
        err.response?.data?.message ||
          'Failed to start interview session. Ensure your resume or repository is ready.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitAnswer = async (e) => {
    e.preventDefault();
    if (!currentAnswer.trim() || !session || loading) return;

    setErrorMsg('');
    setLoading(true);
    const answerToSubmit = currentAnswer.trim();
    setCurrentAnswer('');

    try {
      const res = await interviewApi.submitAnswer({
        interviewId: session.interviewId,
        answer: answerToSubmit,
        turnNumber: session.currentTurn
      });

      if (res.data?.success) {
        const newHistory = [
          ...interviewHistory,
          {
            type: 'user',
            turn: session.currentTurn,
            answer: answerToSubmit,
            evaluationStatus: res.data.evaluationStatus || 'completed',
            evaluationError: res.data.evaluationError || '',
            evaluation: res.data.latestEvaluation
          }
        ];

        if (res.data.isFinished) {
          setFinalReport(res.data.finalReport);
          setCompletedTurns(res.data.turns || []);
          setSession((prev) => ({ ...prev, status: 'completed' }));
          if ((res.data.finalReport?.averageScore || 0) >= 70) {
            fireCelebration();
          }
        } else {
          const nextQ = res.data.nextQuestion;
          newHistory.push({
            type: 'ai',
            turn: nextQ.turnNumber,
            question: nextQ.question,
            topicOrProject: nextQ.topicOrProject,
            contextSource: nextQ.contextSource,
            difficulty: nextQ.difficulty,
            sourceFiles: nextQ.sourceFiles || []
          });
          setSession((prev) => ({
            ...prev,
            currentTurn: nextQ.turnNumber,
            question: nextQ.question,
            difficulty: nextQ.difficulty
          }));
        }
        setInterviewHistory(newHistory);
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to evaluate answer.');
      setCurrentAnswer(answerToSubmit);
    } finally {
      setLoading(false);
    }
  };

  const handleRetryEvaluation = async (turnNumber) => {
    if (!session) return;
    setRetryingTurn(turnNumber);
    setErrorMsg('');
    try {
      const res = await interviewApi.retryEvaluation(session.interviewId, turnNumber);
      if (res.data?.success) {
        setInterviewHistory((prev) =>
          prev.map((item) =>
            item.type === 'user' && item.turn === turnNumber
              ? {
                  ...item,
                  evaluationStatus: res.data.evaluationStatus,
                  evaluationError: res.data.evaluationError || '',
                  evaluation: res.data.evaluation
                }
              : item
          )
        );
        if (res.data.finalReport) setFinalReport(res.data.finalReport);
        setCompletedTurns((prev) =>
          prev.map((t) =>
            t.turnNumber === turnNumber
              ? {
                  ...t,
                  evaluationStatus: res.data.evaluationStatus,
                  evaluationError: res.data.evaluationError || '',
                  evaluation: res.data.evaluation
                }
              : t
          )
        );
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Retry failed.');
    } finally {
      setRetryingTurn(null);
    }
  };

  const handleReset = () => {
    setSession(null);
    setFinalReport(null);
    setCompletedTurns([]);
    setInterviewHistory([]);
    setCurrentAnswer('');
    setErrorMsg('');
  };

  const getScoreColor = (score, scale = 100) => {
    const pct = scale === 10 ? score * 10 : score;
    if (pct >= 75) return 'var(--emerald)';
    if (pct >= 50) return 'var(--amber)';
    return 'var(--rose)';
  };

  return (
    <div style={{ padding: '2rem 0 5rem' }}>
      <div className="container">
        <div style={{ textAlign: 'center', marginBottom: '2.25rem' }}>
          <div className="badge badge-cyan" style={{ marginBottom: '0.8rem' }}>
            AI TECHNICAL PRACTICE ROOM
          </div>
          <h1 style={{ fontSize: 'clamp(1.9rem, 4vw, 2.9rem)', fontWeight: 800, letterSpacing: '-0.02em', marginBottom: '0.55rem' }}>
            Adaptive Technical Mock Interview
          </h1>
          <p style={{ color: '#94a3b8', maxWidth: '660px', margin: '0 auto', fontSize: '0.98rem', lineHeight: 1.6 }}>
            Practice project-based interviews grounded in your resume, your real GitHub source code, or both — with deterministic technical scoring and post-interview code citations.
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

        {/* 1. SETUP */}
        {!session && (
          <div className="glass-card" style={{ maxWidth: '860px', margin: '0 auto' }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Terminal size={20} color="#38bdf8" /> Configure Interview Session
            </h2>

            {/* Interview Mode Selector */}
            <div style={{ marginBottom: '1.4rem' }}>
              <label style={{ fontSize: '0.82rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.55rem' }}>
                Interview Mode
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
                  <select value={selectedResumeId} onChange={(e) => setSelectedResumeId(e.target.value)} className="select-field">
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
                  Length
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
                      const active = selectedRepoIds.includes(repo._id);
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
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <button
              onClick={handleStartInterview}
              disabled={loading}
              className="btn btn-primary"
              style={{ width: '100%', padding: '0.9rem', fontSize: '1rem' }}
            >
              {loading ? (
                <><Loader2 size={19} className="animate-spin" /> Preparing Your Interview...</>
              ) : (
                <>Launch Mock Interview <ArrowRight size={18} /></>
              )}
            </button>
          </div>
        )}

        {/* 2. ACTIVE INTERVIEW ROOM */}
        {session && (
          <div style={{ maxWidth: '920px', margin: '0 auto' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '1.5rem',
              padding: '0.85rem 1.25rem',
              background: 'rgba(13, 22, 41, 0.75)',
              borderRadius: '12px',
              border: '1px solid rgba(56, 189, 248, 0.22)',
              flexWrap: 'wrap',
              gap: '0.75rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <span className="badge badge-cyan">
                  {session.status === 'completed' ? 'COMPLETED' : `Q ${session.currentTurn} / ${session.maxTurns}`}
                </span>
                <span className="badge badge-indigo">{session.interviewMode || interviewMode}</span>
                <span style={{ fontSize: '0.82rem', color: '#cbd5e1', fontWeight: 600 }}>{session.targetRole}</span>
              </div>
              <button onClick={handleReset} className="btn btn-secondary" style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem' }}>
                <RotateCcw size={14} /> Exit Session
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.4rem', marginBottom: '2rem' }}>
              {interviewHistory.map((item, idx) => (
                <div key={idx}>
                  {item.type === 'ai' && (
                    <div style={{
                      display: 'flex',
                      gap: '1rem',
                      background: 'linear-gradient(145deg, rgba(15, 23, 42, 0.88), rgba(30, 41, 59, 0.42))',
                      border: '1px solid rgba(56, 189, 248, 0.25)',
                      borderRadius: '14px',
                      padding: '1.4rem'
                    }}>
                      <div style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '10px',
                        background: 'linear-gradient(135deg, #0284c7, #38bdf8)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}>
                        <Bot size={20} color="#fff" />
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.45rem' }}>
                          <span style={{ fontSize: '0.74rem', color: '#38bdf8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            Question #{item.turn} · {item.topicOrProject || 'Technical'}
                          </span>
                          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                            {item.difficulty && <span className="badge badge-indigo" style={{ fontSize: '0.65rem' }}>{item.difficulty}</span>}
                            {item.contextSource && <span className="badge badge-cyan" style={{ fontSize: '0.65rem' }}>{item.contextSource.replace('_', ' ')}</span>}
                          </div>
                        </div>

                        <div style={{ fontSize: '1.03rem', color: '#f8fafc', lineHeight: 1.62, fontWeight: 500 }}>
                          {item.question}
                        </div>

                        {item.sourceFiles?.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.85rem' }}>
                            {item.sourceFiles.map((sf, sIdx) => {
                              const label = `${sf.projectName ? `${sf.projectName}: ` : ''}${sf.filePath}${sf.startLine ? `:${sf.startLine}-${sf.endLine}` : ''}`;
                              const safeUrl = typeof sf.url === 'string' && sf.url.startsWith('https://github.com/') ? sf.url : '';
                              const pillStyle = {
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.3rem',
                                fontSize: '0.72rem',
                                fontFamily: 'JetBrains Mono',
                                color: '#93c5fd',
                                background: 'rgba(56, 189, 248, 0.08)',
                                border: '1px solid rgba(56, 189, 248, 0.2)',
                                padding: '0.2rem 0.55rem',
                                borderRadius: '6px',
                                textDecoration: 'none'
                              };
                              return safeUrl ? (
                                <a
                                  key={sIdx}
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={pillStyle}
                                  title={sf.commitSha ? `View on GitHub @ ${sf.commitSha.slice(0, 7)}` : 'View on GitHub'}
                                >
                                  <FileCode2 size={12} />
                                  {label}
                                  <ExternalLink size={11} />
                                </a>
                              ) : (
                                <span key={sIdx} style={pillStyle}>
                                  <FileCode2 size={12} />
                                  {label}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {item.type === 'user' && (
                    <div style={{ marginTop: '1rem' }}>
                      <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end', marginBottom: '1rem' }}>
                        <div style={{
                          maxWidth: '85%',
                          background: 'rgba(30, 41, 59, 0.78)',
                          border: '1px solid rgba(148, 163, 184, 0.22)',
                          borderRadius: '14px',
                          padding: '1.15rem',
                          color: '#e2e8f0',
                          fontSize: '0.94rem',
                          lineHeight: 1.6
                        }}>
                          <div style={{ fontSize: '0.7rem', color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.25rem' }}>
                            Your Response
                          </div>
                          {item.answer}
                        </div>
                        <div style={{
                          width: '38px',
                          height: '38px',
                          borderRadius: '10px',
                          background: 'rgba(56, 189, 248, 0.15)',
                          border: '1px solid rgba(56, 189, 248, 0.3)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0
                        }}>
                          <User size={18} color="#38bdf8" />
                        </div>
                      </div>

                      {item.evaluationStatus === 'incomplete' && (
                        <div className="glass-card" style={{ borderColor: 'rgba(245, 158, 11, 0.4)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                          <div style={{ fontSize: '0.86rem', color: '#fde68a' }}>
                            Evaluation incomplete: {item.evaluationError || 'AI evaluator temporarily unavailable.'}
                          </div>
                          <button
                            onClick={() => handleRetryEvaluation(item.turn)}
                            disabled={retryingTurn === item.turn}
                            className="btn btn-secondary"
                            style={{ padding: '0.4rem 0.85rem', fontSize: '0.8rem' }}
                          >
                            <RefreshCw size={14} className={retryingTurn === item.turn ? 'animate-spin' : ''} />
                            Retry Evaluation
                          </button>
                        </div>
                      )}

                      {item.evaluation && item.evaluationStatus !== 'incomplete' && (
                        <div className="glass-card" style={{ border: '1px solid rgba(56, 189, 248, 0.32)', background: 'rgba(10, 18, 36, 0.9)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <Award size={18} color="#38bdf8" />
                              <span style={{ fontSize: '0.94rem', fontWeight: 800 }}>
                                {item.evaluation.rubricType === 'behavioral' ? 'STAR Behavioral Evaluation' : 'Technical Evaluation (Weighted Rubric)'}
                              </span>
                            </div>
                            <span style={{ fontSize: '1.25rem', fontWeight: 800, fontFamily: 'JetBrains Mono', color: getScoreColor(item.evaluation.overallScore) }}>
                              {item.evaluation.overallScore} / 100
                            </span>
                          </div>

                          {item.evaluation.rubricType === 'behavioral' ? (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.7rem', marginBottom: '1rem' }}>
                              {['situation', 'task', 'action', 'result'].map((pillar) => {
                                const p = item.evaluation.starBreakdown?.[pillar] || { score: 0, feedback: '' };
                                return (
                                  <div key={pillar} style={{ background: 'rgba(15, 23, 42, 0.75)', borderRadius: '8px', padding: '0.7rem', border: '1px solid rgba(148,163,184,0.14)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: '#94a3b8' }}>
                                      <span>{pillar}</span>
                                      <span style={{ color: getScoreColor(p.score, 10), fontFamily: 'JetBrains Mono' }}>{p.score}/10</span>
                                    </div>
                                    <p style={{ fontSize: '0.75rem', color: '#cbd5e1', marginTop: '0.3rem', lineHeight: 1.4 }}>{p.feedback}</p>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.7rem', marginBottom: '1rem' }}>
                              {[
                                { label: 'Correctness (40%)', val: item.evaluation.technicalCorrectness },
                                { label: 'Implementation (25%)', val: item.evaluation.implementationUnderstanding },
                                { label: 'Depth (20%)', val: item.evaluation.conceptualDepth },
                                { label: 'Clarity (15%)', val: item.evaluation.communicationClarity }
                              ].map((metric) => (
                                <div key={metric.label} style={{ background: 'rgba(15, 23, 42, 0.75)', borderRadius: '8px', padding: '0.7rem', border: '1px solid rgba(148,163,184,0.14)' }}>
                                  <div style={{ fontSize: '0.7rem', color: '#94a3b8', fontWeight: 600 }}>{metric.label}</div>
                                  <div style={{ fontSize: '1.15rem', fontWeight: 800, fontFamily: 'JetBrains Mono', color: getScoreColor(metric.val || 0), marginTop: '0.2rem' }}>
                                    {metric.val ?? '—'}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {item.evaluation.summary && (
                            <p style={{ fontSize: '0.86rem', color: '#cbd5e1', lineHeight: 1.55, marginBottom: '0.75rem' }}>
                              {item.evaluation.summary}
                            </p>
                          )}

                          {item.evaluation.incorrectStatements?.length > 0 && (
                            <div style={{ background: 'rgba(244,63,94,0.1)', borderLeft: '3px solid #f43f5e', padding: '0.6rem 0.9rem', borderRadius: '4px', fontSize: '0.82rem', color: '#fecdd3', marginBottom: '0.6rem' }}>
                              <strong>Needs correction:</strong> {item.evaluation.incorrectStatements.join(' • ')}
                            </div>
                          )}

                          {item.evaluation.missingConcepts?.length > 0 && (
                            <div style={{ background: 'rgba(245,158,11,0.1)', borderLeft: '3px solid #f59e0b', padding: '0.6rem 0.9rem', borderRadius: '4px', fontSize: '0.82rem', color: '#fde68a' }}>
                              <strong>Missing concepts:</strong> {item.evaluation.missingConcepts.join(' • ')}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {!finalReport && (
              <form onSubmit={handleSubmitAnswer} className="glass-card" style={{ padding: '1.25rem' }}>
                <label style={{ fontSize: '0.84rem', fontWeight: 600, color: '#cbd5e1', display: 'block', marginBottom: '0.6rem' }}>
                  Explain your implementation, trade-offs, and failure handling:
                </label>
                <textarea
                  required
                  rows={4}
                  value={currentAnswer}
                  onChange={(e) => setCurrentAnswer(e.target.value)}
                  placeholder="Describe what your code does, why you chose that approach, edge cases, and any improvements you'd make..."
                  className="textarea-field"
                  style={{ marginBottom: '1rem', fontSize: '0.94rem' }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>{currentAnswer.length} characters</span>
                  <button type="submit" disabled={loading || !currentAnswer.trim()} className="btn btn-primary" style={{ padding: '0.7rem 1.7rem' }}>
                    {loading ? (
                      <><Loader2 size={17} className="animate-spin" /> Evaluating &amp; advancing...</>
                    ) : (
                      <>Submit Answer <Send size={15} /></>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* 3. FINAL REPORT + SOURCE INSPECTION */}
            {finalReport && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                <div className="glass-card" style={{
                  border: '1px solid rgba(16, 185, 129, 0.4)',
                  background: 'linear-gradient(145deg, rgba(13, 22, 41, 0.95), rgba(6, 78, 59, 0.2))',
                  textAlign: 'center',
                  padding: '2.2rem 1.8rem'
                }}>
                  <h2 style={{ fontSize: '1.75rem', fontWeight: 800, color: '#fff', marginBottom: '0.5rem' }}>
                    Interview Completed
                  </h2>
                  <span className="badge badge-emerald" style={{ fontSize: '0.88rem', padding: '0.35rem 1rem', marginBottom: '1.25rem' }}>
                    {finalReport.verdict}
                  </span>

                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: '0.5rem', marginBottom: '1.5rem' }}>
                    <span style={{ fontSize: '3.2rem', fontWeight: 900, fontFamily: 'JetBrains Mono', color: '#fff' }}>
                      {finalReport.averageScore}
                    </span>
                    <span style={{ fontSize: '1.15rem', color: '#94a3b8' }}>/ 100</span>
                  </div>

                  {finalReport.topicBreakdown?.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.6rem', marginBottom: '1.5rem' }}>
                      {finalReport.topicBreakdown.map((tb) => (
                        <span key={tb.topic} className="badge badge-indigo">
                          {tb.topic}: {tb.averageScore}
                        </span>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '1rem', textAlign: 'left', marginBottom: '1.75rem' }}>
                    <div style={{ background: 'rgba(15, 23, 42, 0.72)', padding: '1.1rem', borderRadius: '10px' }}>
                      <h4 style={{ fontSize: '0.8rem', color: '#34d399', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.5rem' }}>Key Strengths</h4>
                      <ul style={{ paddingLeft: '1.1rem', color: '#cbd5e1', fontSize: '0.85rem', lineHeight: 1.55 }}>
                        {(finalReport.keyStrengths || []).map((s, i) => <li key={i}>{s}</li>)}
                      </ul>
                    </div>
                    <div style={{ background: 'rgba(15, 23, 42, 0.72)', padding: '1.1rem', borderRadius: '10px' }}>
                      <h4 style={{ fontSize: '0.8rem', color: '#fb923c', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.5rem' }}>Areas to Prepare</h4>
                      <ul style={{ paddingLeft: '1.1rem', color: '#cbd5e1', fontSize: '0.85rem', lineHeight: 1.55 }}>
                        {(finalReport.areasForPreparation?.length ? finalReport.areasForPreparation : finalReport.priorityImprovements || []).map((tip, i) => <li key={i}>{tip}</li>)}
                      </ul>
                    </div>
                  </div>

                  <button onClick={handleReset} className="btn btn-primary" style={{ padding: '0.8rem 2rem' }}>
                    <RotateCcw size={17} /> Start Another Interview
                  </button>
                </div>

                {/* Per-question code & ideal answer review (ONLY shown after completion) */}
                {completedTurns.length > 0 && (
                  <div className="glass-card">
                    <h3 style={{ fontSize: '1.15rem', fontWeight: 800, marginBottom: '1rem' }}>
                      Post-Interview Code &amp; Answer Review
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
                      {completedTurns.map((t) => (
                        <div key={t.turnNumber} style={{ background: 'rgba(15, 23, 42, 0.7)', border: '1px solid rgba(148,163,184,0.16)', borderRadius: '12px', padding: '1.1rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.45rem' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#38bdf8' }}>
                              Q{t.turnNumber} · {t.topicOrProject}
                            </span>
                            <span style={{ fontFamily: 'JetBrains Mono', fontSize: '0.85rem', fontWeight: 700, color: t.evaluationStatus === 'incomplete' ? '#f59e0b' : getScoreColor(t.evaluation?.overallScore || 0) }}>
                              {t.evaluationStatus === 'incomplete' ? 'Incomplete' : `${t.evaluation?.overallScore ?? 0}/100`}
                            </span>
                          </div>
                          <p style={{ fontSize: '0.92rem', fontWeight: 600, color: '#f8fafc', marginBottom: '0.5rem' }}>{t.question}</p>

                          {t.evaluation?.idealAnswer && (
                            <div style={{ background: 'rgba(16,185,129,0.08)', borderLeft: '3px solid #10b981', padding: '0.65rem 0.9rem', borderRadius: '4px', fontSize: '0.84rem', color: '#d1fae5', marginBottom: '0.6rem' }}>
                              <strong>Suggested ideal answer:</strong> {t.evaluation.idealAnswer}
                            </div>
                          )}

                          {t.sourceReferences?.length > 0 && (
                            <div style={{ marginTop: '0.5rem' }}>
                              <button
                                type="button"
                                onClick={() => setExpandedSnippet((p) => ({ ...p, [t.turnNumber]: !p[t.turnNumber] }))}
                                style={{ background: 'none', border: 'none', color: '#93c5fd', fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}
                              >
                                <FileCode2 size={13} />
                                {t.sourceReferences.length} source file{t.sourceReferences.length > 1 ? 's' : ''} cited
                                {expandedSnippet[t.turnNumber] ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                              </button>
                              {expandedSnippet[t.turnNumber] && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginTop: '0.6rem' }}>
                                  {t.sourceReferences.map((ref, rIdx) => {
                                    const safeUrl = typeof ref.url === 'string' && ref.url.startsWith('https://github.com/') ? ref.url : '';
                                    const headerText = `${ref.repositoryName} / ${ref.filePath} (${ref.functionName}) L${ref.startLine}-${ref.endLine}`;
                                    return (
                                      <div key={rIdx} style={{ borderRadius: '8px', border: '1px solid rgba(56,189,248,0.18)', overflow: 'hidden' }}>
                                        <div style={{ background: 'rgba(56,189,248,0.1)', padding: '0.35rem 0.7rem', fontSize: '0.72rem', fontFamily: 'JetBrains Mono', color: '#bae6fd', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                                          {safeUrl ? (
                                            <a
                                              href={safeUrl}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              style={{ color: '#bae6fd', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                                            >
                                              {headerText}
                                              <ExternalLink size={11} />
                                            </a>
                                          ) : (
                                            <span>{headerText}</span>
                                          )}
                                          {ref.commitSha && (
                                            <span style={{ color: '#7dd3fc', opacity: 0.8 }}>@{ref.commitSha.slice(0, 7)}</span>
                                          )}
                                        </div>
                                        <pre style={{ margin: 0, padding: '0.65rem', background: '#04060a', color: '#cbd5e1', fontSize: '0.74rem', overflowX: 'auto', fontFamily: 'JetBrains Mono' }}>
                                          {ref.snippet}
                                        </pre>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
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
        )}
      </div>
    </div>
  );
}
