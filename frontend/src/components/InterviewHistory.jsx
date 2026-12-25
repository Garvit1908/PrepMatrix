import React, { useState, useEffect, useCallback } from 'react';
import { History, Trash2, Loader2 } from 'lucide-react';
import { interviewApi } from '../services/api';

export default function InterviewHistory({ user, onRequireAuth, onLaunchNew }) {
  const [interviews, setInterviews] = useState([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await interviewApi.getMyInterviews();
      if (res.data?.success) {
        setInterviews(res.data.interviews || []);
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to load interview history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    let active = true;
    interviewApi
      .getMyInterviews()
      .then((res) => {
        if (active && res.data?.success) {
          setInterviews(res.data.interviews || []);
        }
      })
      .catch((err) => {
        if (active) setErrorMsg(err.response?.data?.message || 'Failed to load interview history');
      });
    return () => {
      active = false;
    };
  }, [user]);

  const handleDelete = async (id) => {
    if (!user) {
      if (onRequireAuth) onRequireAuth();
      return;
    }
    if (!window.confirm('Delete this interview record?')) return;
    try {
      await interviewApi.deleteInterview(id);
      fetchHistory();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to delete interview record');
    }
  };

  const visibleInterviews = user ? interviews : [];

  return (
    <div style={{ padding: '2rem 0 5rem' }}>
      <div className="container">

        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '2rem' }}>
          <div>
            <div className="badge badge-emerald" style={{ marginBottom: '0.5rem' }}>
              <span>📈</span> PERFORMANCE TRACKER
            </div>
            <h1 style={{ fontSize: '2.2rem', fontWeight: 800 }}>Interview History</h1>
            <p style={{ color: '#94a3b8', fontSize: '0.95rem' }}>
              Review your past mock interview scores, hiring verdicts, and detailed feedback.
            </p>
          </div>
          <button onClick={() => { if (!user && onRequireAuth) onRequireAuth(); else onLaunchNew(); }} className="btn btn-primary">
            Start New Interview
          </button>
        </div>

        {errorMsg && user && (
          <div style={{
            background: 'rgba(244, 63, 94, 0.14)',
            border: '1px solid rgba(244, 63, 94, 0.4)',
            color: '#fca5a5',
            padding: '0.85rem 1.25rem',
            borderRadius: '10px',
            marginBottom: '1.25rem',
            fontSize: '0.9rem'
          }}>
            {errorMsg}
          </div>
        )}

        {/* Unauthenticated State */}
        {!user ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: '4rem 2rem' }}>
            <History size={48} color="#64748b" style={{ margin: '0 auto 1rem' }} />
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>Sign In to View Interview History</h3>
            <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginBottom: '1.5rem', maxWidth: '420px', margin: '0 auto 1.5rem' }}>
              Your scores, STAR performance evaluations, and session logs are tied to your account.
            </p>
            <button onClick={onRequireAuth} className="btn btn-primary">
              Sign In to Your Account
            </button>
          </div>
        ) : loading ? (
          <div style={{ textAlign: 'center', padding: '4rem 0' }}>
            <Loader2 size={36} className="animate-spin" color="#38bdf8" style={{ margin: '0 auto' }} />
          </div>
        ) : (!visibleInterviews || visibleInterviews.length === 0) ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: '4rem 2rem' }}>
            <History size={48} color="#64748b" style={{ margin: '0 auto 1rem' }} />
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>No interview history found</h3>
            <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginBottom: '1.5rem', maxWidth: '420px', margin: '0 auto 1.5rem' }}>
              Launch an adaptive technical interview to evaluate your system design and coding communication skills against the STAR rubric.
            </p>
            <button onClick={onLaunchNew} className="btn btn-orange">
              Start Your First Mock Interview
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {visibleInterviews.map((item) => (
              <div key={item._id} className="glass-card" style={{ padding: '1.25rem 1.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
                  <div style={{
                    width: '46px',
                    height: '46px',
                    borderRadius: '12px',
                    background: item.finalReport?.averageScore >= 70 ? 'rgba(16, 185, 129, 0.15)' : 'rgba(249, 115, 22, 0.15)',
                    border: `1px solid ${item.finalReport?.averageScore >= 70 ? 'rgba(16, 185, 129, 0.4)' : 'rgba(249, 115, 22, 0.4)'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: 'JetBrains Mono',
                    fontSize: '1.1rem',
                    fontWeight: 800,
                    color: item.finalReport?.averageScore >= 70 ? '#34d399' : '#fb923c'
                  }}>
                    {item.finalReport?.averageScore || 0}
                  </div>

                  <div>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#f8fafc', marginBottom: '0.25rem' }}>
                      {item.targetRole}
                    </h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.8rem', color: '#94a3b8', flexWrap: 'wrap' }}>
                      <span>{new Date(item.createdAt).toLocaleDateString()} at {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      <span>•</span>
                      <span>{item.maxTurns} Questions</span>
                      {item.interviewMode && (
                        <>
                          <span>•</span>
                          <span style={{ textTransform: 'capitalize', color: '#38bdf8' }}>{item.interviewMode} mode</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                  <span className={`badge ${item.status === 'completed' ? (item.finalReport?.averageScore >= 70 ? 'badge-emerald' : 'badge-orange') : 'badge-cyan'}`}>
                    {item.status === 'completed' ? (item.finalReport?.verdict || 'COMPLETED') : 'IN PROGRESS'}
                  </span>

                  <button
                    onClick={() => handleDelete(item._id)}
                    className="btn btn-secondary"
                    style={{ padding: '0.45rem', color: '#fca5a5' }}
                    title="Delete Record"
                  >
                    <Trash2 size={16} />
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
