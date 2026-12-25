import React, { useState, useEffect, useCallback } from 'react';
import {
  GitBranch,
  Plus,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  FileCode2,
  Layers,
  ShieldAlert,
  ExternalLink,
  Sparkles,
  ArrowRight
} from 'lucide-react';
import { repositoryApi } from '../services/api';

const ACTIVE_STATUSES = new Set(['pending', 'fetching', 'chunking', 'embedding']);

const STATUS_BADGE = {
  pending: 'badge-cyan',
  fetching: 'badge-cyan',
  chunking: 'badge-indigo',
  embedding: 'badge-indigo',
  completed: 'badge-emerald',
  partial: 'badge-orange',
  failed: 'badge-rose'
};

export default function GitHubRepositories({
  user,
  resumes = [],
  repositories = [],
  detectedFromResumes = [],
  onRefreshRepositories,
  onRequireAuth,
  onStartCodeInterview
}) {
  const [repoUrl, setRepoUrl] = useState('');
  const [selectedResumeId, setSelectedResumeId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const effectiveResumeId = selectedResumeId || (resumes[0]?._id ?? '');
  const hasActiveJobs = repositories.some((r) => ACTIVE_STATUSES.has(r.status));

  const pollActive = useCallback(() => {
    if (!user || !hasActiveJobs) return undefined;
    const timer = setInterval(() => {
      if (onRefreshRepositories) onRefreshRepositories();
    }, 3000);
    return () => clearInterval(timer);
  }, [user, hasActiveJobs, onRefreshRepositories]);

  useEffect(() => pollActive(), [pollActive]);

  const handleConnect = async (e) => {
    e.preventDefault();
    if (!user) {
      if (onRequireAuth) onRequireAuth();
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const res = await repositoryApi.connect({
        repositoryUrl: repoUrl.trim(),
        resumeId: effectiveResumeId || null,
        projectName: projectName.trim()
      });
      setSuccessMsg(res.data?.message || 'Repository connected and queued for indexing.');
      setRepoUrl('');
      setProjectName('');
      if (onRefreshRepositories) onRefreshRepositories();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not connect repository.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickImport = async (item) => {
    if (!user) {
      if (onRequireAuth) onRequireAuth();
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setBusyId(item.fullName);
    try {
      await repositoryApi.connect({
        repositoryUrl: item.url,
        resumeId: item.resumeId || null,
        projectName: item.name
      });
      setSuccessMsg(`Connected ${item.fullName}. Indexing has started.`);
      if (onRefreshRepositories) onRefreshRepositories();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || `Could not import ${item.fullName}.`);
    } finally {
      setBusyId('');
    }
  };

  const handleReindex = async (repo, force = false) => {
    setErrorMsg('');
    setSuccessMsg('');
    setBusyId(repo._id);
    try {
      await repositoryApi.reindex(repo._id, force);
      setSuccessMsg(`Started ${force ? 'full' : 'incremental'} re-indexing for ${repo.owner}/${repo.name}.`);
      if (onRefreshRepositories) onRefreshRepositories();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to start re-indexing.');
    } finally {
      setBusyId('');
    }
  };

  const handleDelete = async (repo) => {
    if (!window.confirm(`Remove ${repo.owner}/${repo.name} and delete its indexed code chunks?`)) return;
    setErrorMsg('');
    setSuccessMsg('');
    setBusyId(repo._id);
    try {
      await repositoryApi.delete(repo._id);
      setSuccessMsg(`Removed ${repo.owner}/${repo.name}.`);
      if (onRefreshRepositories) onRefreshRepositories();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to remove repository.');
    } finally {
      setBusyId('');
    }
  };

  const unimported = detectedFromResumes.filter((item) => !item.alreadyConnected);

  return (
    <div style={{ padding: '2rem 0 5rem' }}>
      <div className="container">

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '1rem', marginBottom: '2rem' }}>
          <div>
            <div className="badge badge-indigo" style={{ marginBottom: '0.6rem' }}>
              <GitBranch size={12} /> CODE-AWARE RAG
            </div>
            <h1 style={{ fontSize: 'clamp(1.9rem, 3.5vw, 2.5rem)', fontWeight: 800, letterSpacing: '-0.02em' }}>
              GitHub Repositories
            </h1>
            <p style={{ color: '#94a3b8', fontSize: '0.95rem', maxWidth: '640px', marginTop: '0.35rem' }}>
              Connect public GitHub projects so your mock interviewer can ground technical questions and evaluations in your real source code.
            </p>
          </div>
          {repositories.some((r) => r.status === 'completed' || r.status === 'partial') && (
            <button onClick={() => { if (onStartCodeInterview) onStartCodeInterview(); }} className="btn btn-primary">
              <Sparkles size={16} /> Start Code-Based Interview <ArrowRight size={16} />
            </button>
          )}
        </div>

        {/* Privacy & External Processing Notice */}
        <div style={{
          background: 'rgba(56, 189, 248, 0.08)',
          border: '1px solid rgba(56, 189, 248, 0.25)',
          borderRadius: '12px',
          padding: '0.85rem 1.15rem',
          display: 'flex',
          alignItems: 'flex-start',
          gap: '0.75rem',
          marginBottom: '1.75rem',
          fontSize: '0.85rem',
          color: '#cbd5e1',
          lineHeight: 1.5
        }}>
          <ShieldAlert size={18} color="#38bdf8" style={{ flexShrink: 0, marginTop: '2px' }} />
          <div>
            <strong>Public repositories only.</strong> Selected source code is processed in memory (never cloned permanently or executed), common secrets are redacted automatically, and code snippets may be sent to external AI/embedding services solely to generate and evaluate your interview.
          </div>
        </div>

        {errorMsg && (
          <div style={{
            background: 'rgba(244, 63, 94, 0.14)',
            border: '1px solid rgba(244, 63, 94, 0.4)',
            color: '#fca5a5',
            padding: '0.85rem 1.15rem',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            marginBottom: '1.25rem',
            fontSize: '0.9rem'
          }}>
            <AlertTriangle size={17} /> <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div style={{
            background: 'rgba(16, 185, 129, 0.14)',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            color: '#6ee7b7',
            padding: '0.85rem 1.15rem',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            marginBottom: '1.25rem',
            fontSize: '0.9rem'
          }}>
            <CheckCircle2 size={17} /> <span>{successMsg}</span>
          </div>
        )}

        {!user ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: '4rem 2rem' }}>
            <GitBranch size={46} color="#64748b" style={{ margin: '0 auto 1rem' }} />
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>Sign in to connect repositories</h3>
            <p style={{ color: '#94a3b8', fontSize: '0.9rem', maxWidth: '420px', margin: '0 auto 1.5rem' }}>
              Your indexed repositories and code embeddings are strictly isolated to your account.
            </p>
            <button onClick={onRequireAuth} className="btn btn-primary">Sign In</button>
          </div>
        ) : (
          <>
            {/* Connect Form */}
            <form onSubmit={handleConnect} className="glass-card" style={{ marginBottom: '1.75rem' }}>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Plus size={18} color="#38bdf8" /> Connect a Public GitHub Repository
              </h2>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', marginBottom: '1rem' }}>
                <div style={{ gridColumn: 'span 1' }}>
                  <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                    GitHub Repository URL
                  </label>
                  <input
                    type="url"
                    required
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    placeholder="https://github.com/username/project"
                    className="select-field"
                    style={{ width: '100%' }}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                    Associate with Resume (optional)
                  </label>
                  <select
                    value={effectiveResumeId}
                    onChange={(e) => setSelectedResumeId(e.target.value)}
                    className="select-field"
                  >
                    <option value="">No specific resume</option>
                    {resumes.map((r) => (
                      <option key={r._id} value={r._id}>{r.filename}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                    Project Name (optional)
                  </label>
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="e.g. MediConnect"
                    className="select-field"
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              <button type="submit" disabled={submitting} className="btn btn-primary">
                {submitting ? (
                  <><Loader2 size={16} className="animate-spin" /> Connecting...</>
                ) : (
                  <><GitBranch size={16} /> Connect &amp; Index Repository</>
                )}
              </button>
            </form>

            {/* Detected From Resume */}
            {unimported.length > 0 && (
              <div className="glass-card" style={{ marginBottom: '1.75rem', borderColor: 'rgba(99, 102, 241, 0.35)' }}>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                  Detected in Your Resumes
                </h3>
                <p style={{ color: '#94a3b8', fontSize: '0.82rem', marginBottom: '1rem' }}>
                  Import public repository links found directly inside your uploaded PDF resumes.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                  {unimported.map((item) => (
                    <div
                      key={item.fullName}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.75rem',
                        padding: '0.6rem 0.9rem',
                        borderRadius: '10px',
                        background: 'rgba(15, 23, 42, 0.75)',
                        border: '1px solid rgba(148, 163, 184, 0.2)'
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '0.85rem', fontWeight: 700, fontFamily: 'JetBrains Mono' }}>{item.fullName}</div>
                        <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>from {item.resumeFilename}</div>
                      </div>
                      <button
                        onClick={() => handleQuickImport(item)}
                        disabled={busyId === item.fullName}
                        className="btn btn-secondary"
                        style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem' }}
                      >
                        {busyId === item.fullName ? <Loader2 size={14} className="animate-spin" /> : 'Import'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Connected Repositories Grid */}
            {repositories.length === 0 ? (
              <div className="glass-card" style={{ textAlign: 'center', padding: '3.5rem 2rem' }}>
                <FileCode2 size={44} color="#64748b" style={{ margin: '0 auto 1rem' }} />
                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: '0.4rem' }}>No repositories connected yet</h3>
                <p style={{ color: '#94a3b8', fontSize: '0.88rem', maxWidth: '430px', margin: '0 auto' }}>
                  Paste any public GitHub URL above to start indexing your architecture, controllers, models, and components.
                </p>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: '1.25rem' }}>
                {repositories.map((repo) => {
                  const isBusy = busyId === repo._id || ACTIVE_STATUSES.has(repo.status);
                  return (
                    <div key={repo._id} className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
                        <div style={{ minWidth: 0 }}>
                          <a
                            href={repo.repositoryUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                              fontSize: '1.05rem',
                              fontWeight: 700,
                              color: '#f8fafc',
                              textDecoration: 'none',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.35rem',
                              wordBreak: 'break-word'
                            }}
                          >
                            {repo.owner}/{repo.name}
                            <ExternalLink size={13} color="#94a3b8" />
                          </a>
                          {repo.projectName && repo.projectName !== repo.name && (
                            <div style={{ fontSize: '0.78rem', color: '#38bdf8', marginTop: '0.15rem' }}>
                              Project: {repo.projectName}
                            </div>
                          )}
                        </div>
                        <span className={`badge ${STATUS_BADGE[repo.status] || 'badge-cyan'}`} style={{ flexShrink: 0 }}>
                          {ACTIVE_STATUSES.has(repo.status) && <Loader2 size={11} className="animate-spin" />}
                          {repo.status}
                        </span>
                      </div>

                      <div style={{ fontSize: '0.8rem', color: '#94a3b8', lineHeight: 1.45 }}>
                        {repo.progressMessage}
                      </div>

                      <div style={{ display: 'flex', gap: '1rem', fontSize: '0.78rem', fontFamily: 'JetBrains Mono', color: '#cbd5e1', flexWrap: 'wrap' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                          <FileCode2 size={13} color="#38bdf8" /> {repo.indexedFileCount || 0} files
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                          <Layers size={13} color="#818cf8" /> {repo.totalChunkCount || 0} chunks
                        </span>
                        {repo.latestCommitSha && (
                          <span style={{ color: '#64748b' }}>@{repo.latestCommitSha.slice(0, 7)}</span>
                        )}
                      </div>

                      {repo.languages?.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                          {repo.languages.slice(0, 5).map((lang) => (
                            <span
                              key={lang}
                              style={{
                                fontSize: '0.7rem',
                                padding: '0.2rem 0.55rem',
                                borderRadius: '999px',
                                background: 'rgba(148, 163, 184, 0.12)',
                                color: '#cbd5e1'
                              }}
                            >
                              {lang}
                            </span>
                          ))}
                        </div>
                      )}

                      {repo.failedFilePaths?.length > 0 && (
                        <div style={{
                          fontSize: '0.75rem',
                          color: '#fde68a',
                          background: 'rgba(245, 158, 11, 0.1)',
                          border: '1px solid rgba(245, 158, 11, 0.25)',
                          padding: '0.45rem 0.7rem',
                          borderRadius: '8px'
                        }}>
                          {repo.failedFilePaths.length} file(s) failed to download; previous vectors preserved. Retry re-index.
                        </div>
                      )}

                      {repo.processingErrors?.length > 0 && (
                        <div style={{
                          fontSize: '0.76rem',
                          color: '#fdba74',
                          background: 'rgba(245, 158, 11, 0.1)',
                          border: '1px solid rgba(245, 158, 11, 0.25)',
                          padding: '0.5rem 0.7rem',
                          borderRadius: '8px'
                        }}>
                          {repo.processingErrors[0]}
                        </div>
                      )}

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: '0.6rem', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                        <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                          {repo.lastIndexedAt ? `Updated ${new Date(repo.lastIndexedAt).toLocaleDateString()}` : 'Not indexed yet'}
                        </span>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button
                            onClick={() => handleReindex(repo, false)}
                            disabled={isBusy}
                            className="btn btn-secondary"
                            style={{ padding: '0.35rem 0.7rem', fontSize: '0.76rem' }}
                            title="Incremental re-index"
                          >
                            <RefreshCw size={13} className={isBusy ? 'animate-spin' : ''} /> Re-index
                          </button>
                          <button
                            onClick={() => handleDelete(repo)}
                            disabled={busyId === repo._id}
                            className="btn btn-secondary"
                            style={{ padding: '0.35rem 0.55rem', color: '#fca5a5' }}
                            title="Remove repository"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
