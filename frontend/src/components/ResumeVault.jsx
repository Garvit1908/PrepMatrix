import React from 'react';
import { FileText, Trash2, ArrowRight, Award, Plus, Calendar, AlertCircle } from 'lucide-react';
import { resumeApi } from '../services/api';

export default function ResumeVault({ user, resumes, onRefreshResumes, onSelectForInterview, onSelectForAts, onOpenUpload, onRequireAuth }) {
  const uniqueResumes = React.useMemo(() => {
    if (!user || !resumes || !Array.isArray(resumes)) return [];
    const seen = new Set();
    const result = [];
    for (const r of resumes) {
      if (!seen.has(r.filename)) {
        seen.add(r.filename);
        result.push(r);
      }
    }
    return result;
  }, [user, resumes]);

  const handleDelete = async (id) => {
    if (!user) {
      onRequireAuth && onRequireAuth();
      return;
    }
    if (!window.confirm('Delete this resume from your vault?')) return;
    try {
      await resumeApi.deleteResume(id);
      onRefreshResumes();
    } catch (err) {
      alert('Failed to delete resume');
    }
  };

  return (
    <div style={{ padding: '2rem 0 5rem' }}>
      <div className="container">
        
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '2rem' }}>
          <div>
            <div className="badge badge-cyan" style={{ marginBottom: '0.5rem' }}>
              <span>📁</span> RESUME REPOSITORY
            </div>
            <h1 style={{ fontSize: '2.2rem', fontWeight: 800 }}>Resume Vault</h1>
            <p style={{ color: '#94a3b8', fontSize: '0.95rem' }}>
              Your uploaded resumes, extracted engineering skills, and match history.
            </p>
          </div>
          <button onClick={() => { if (!user && onRequireAuth) onRequireAuth(); else onOpenUpload(); }} className="btn btn-primary">
            <Plus size={18} /> Upload New Resume
          </button>
        </div>

        {/* Unauthenticated State */}
        {!user ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: '4rem 2rem' }}>
            <FileText size={48} color="#64748b" style={{ margin: '0 auto 1rem' }} />
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>Sign In to View Your Resume Vault</h3>
            <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginBottom: '1.5rem', maxWidth: '420px', margin: '0 auto 1.5rem' }}>
              Your uploaded resumes and parsed profiles are private and secure. Please sign in to view and manage them.
            </p>
            <button onClick={onRequireAuth} className="btn btn-primary">
              Sign In to Your Account
            </button>
          </div>
        ) : (!uniqueResumes || uniqueResumes.length === 0) ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: '4rem 2rem' }}>
            <FileText size={48} color="#64748b" style={{ margin: '0 auto 1rem' }} />
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>No resumes uploaded yet</h3>
            <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginBottom: '1.5rem', maxWidth: '400px', margin: '0 auto 1.5rem' }}>
              Upload your PDF resume to practice tailored mock interviews and check your ATS keyword match.
            </p>
            <button onClick={onOpenUpload} className="btn btn-orange">
              <Plus size={16} /> Upload Your First Resume
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '1.5rem' }}>
            {uniqueResumes.map((r) => (
              <div key={r._id} className="glass-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                      <div style={{
                        width: '40px',
                        height: '40px',
                        borderRadius: '10px',
                        background: 'rgba(56, 189, 248, 0.1)',
                        border: '1px solid rgba(56, 189, 248, 0.3)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}>
                        <FileText size={20} color="#38bdf8" />
                      </div>
                      <div>
                        <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#f8fafc', wordBreak: 'break-all' }}>
                          {r.filename}
                        </h3>
                        <div style={{ fontSize: '0.75rem', color: '#94a3b8', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <span>{(r.filesize / 1024).toFixed(1)} KB</span>
                          <span>•</span>
                          <span>{new Date(r.createdAt).toLocaleDateString()}</span>
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={() => handleDelete(r._id)}
                      className="btn btn-secondary"
                      style={{ padding: '0.4rem', color: '#fca5a5' }}
                      title="Delete Resume"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  {/* Candidate Name / Info */}
                  {r.parsedData?.personalInfo?.name && (
                    <div style={{ fontSize: '0.85rem', color: '#cbd5e1', marginBottom: '0.75rem' }}>
                      Candidate: <strong>{r.parsedData.personalInfo.name}</strong>
                    </div>
                  )}

                  {/* Skills Chips */}
                  <div style={{ marginBottom: '1.25rem' }}>
                    <div style={{ fontSize: '0.75rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700, marginBottom: '0.4rem' }}>
                      Extracted Skills
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                      {r.parsedData?.skills?.technical?.slice(0, 6).map((s, idx) => (
                        <span key={idx} className="badge badge-cyan" style={{ fontSize: '0.7rem' }}>
                          {s}
                        </span>
                      ))}
                      {(r.parsedData?.skills?.technical?.length || 0) > 6 && (
                        <span style={{ fontSize: '0.7rem', color: '#64748b', alignSelf: 'center' }}>
                          +{r.parsedData.skills.technical.length - 6} more
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Card Footer Actions */}
                <div style={{
                  paddingTop: '1rem',
                  borderTop: '1px solid rgba(255, 255, 255, 0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <Award size={16} color={r.atsScore >= 70 ? '#34d399' : '#f97316'} />
                    <span style={{ fontSize: '0.85rem', fontWeight: 700, fontFamily: 'JetBrains Mono' }}>
                      {r.atsScore > 0 ? `${r.atsScore}/100 ATS` : 'Not Scored'}
                    </span>
                  </div>

                  <button
                    onClick={() => onSelectForInterview(r._id)}
                    className="btn btn-primary"
                    style={{ fontSize: '0.8rem', padding: '0.4rem 0.85rem' }}
                  >
                    <span>Mock Interview</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

              </div>
            ))}
          </div>
        )}

      </div>
    </div>
  );
}
