import React from 'react';
import { Sparkles, User, LogOut } from 'lucide-react';

export default function Navbar({ activeTab, setActiveTab, user, onOpenAuth, onLogout }) {
  return (
    <header style={{
      borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
      background: 'rgba(7, 9, 14, 0.85)',
      backdropFilter: 'blur(20px)',
      position: 'sticky',
      top: 0,
      zIndex: 50,
      padding: '1rem 0'
    }}>
      <div className="container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
        
        {/* Brand Logo matching reference */}
        <div 
          onClick={() => setActiveTab('landing')}
          style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', cursor: 'pointer', flexShrink: 0 }}
        >
          <div style={{
            width: '30px',
            height: '30px',
            borderRadius: '8px',
            background: 'linear-gradient(135deg, #4f46e5, #6366f1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 0 15px rgba(99, 102, 241, 0.4)'
          }}>
            <Sparkles size={17} color="#fff" />
          </div>
          <span style={{ fontSize: '1.18rem', fontWeight: 800, letterSpacing: '-0.03em', color: '#fff', whiteSpace: 'nowrap' }}>
            prepmatrix
          </span>
        </div>

        {/* Center Navigation Links */}
        <nav style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', flexWrap: 'nowrap', overflowX: 'auto', minWidth: 0 }}>
          <button
            onClick={() => {
              setActiveTab('landing');
              setTimeout(() => {
                document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' });
              }, 50);
            }}
            className={`btn-ghost ${activeTab === 'landing' ? 'text-white' : ''}`}
            style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', whiteSpace: 'nowrap', color: activeTab === 'landing' ? '#fff' : '#94a3b8', fontWeight: 500, cursor: 'pointer', border: 'none' }}
          >
            How it works
          </button>

          <button
            onClick={() => setActiveTab('ats')}
            className="btn-ghost"
            style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', whiteSpace: 'nowrap', color: activeTab === 'ats' ? '#fff' : '#94a3b8', fontWeight: 500, cursor: 'pointer', border: 'none' }}
          >
            ATS Scanner
          </button>

          <button
            onClick={() => setActiveTab('interview')}
            className="btn-ghost"
            style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', whiteSpace: 'nowrap', color: activeTab === 'interview' ? '#fff' : '#94a3b8', fontWeight: 500, cursor: 'pointer', border: 'none' }}
          >
            Practice Room
          </button>

          <button
            onClick={() => setActiveTab('resumes')}
            className="btn-ghost"
            style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', whiteSpace: 'nowrap', color: activeTab === 'resumes' ? '#fff' : '#94a3b8', fontWeight: 500, cursor: 'pointer', border: 'none' }}
          >
            Resume Vault
          </button>

          <button
            onClick={() => setActiveTab('repos')}
            className="btn-ghost"
            style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', whiteSpace: 'nowrap', color: activeTab === 'repos' ? '#fff' : '#94a3b8', fontWeight: 500, cursor: 'pointer', border: 'none' }}
          >
            Repositories
          </button>

          <button
            onClick={() => setActiveTab('history')}
            className="btn-ghost"
            style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', whiteSpace: 'nowrap', color: activeTab === 'history' ? '#fff' : '#94a3b8', fontWeight: 500, cursor: 'pointer', border: 'none' }}
          >
            History
          </button>

          {user && (
            <button
              onClick={() => setActiveTab('profile')}
              className="btn-ghost"
              style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', whiteSpace: 'nowrap', color: activeTab === 'profile' ? '#fff' : '#94a3b8', fontWeight: 500, cursor: 'pointer', border: 'none' }}
            >
              Profile
            </button>
          )}
        </nav>

        {/* Right Action Button matching reference */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
          {user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <div
                onClick={() => setActiveTab('profile')}
                title="View & Edit Candidate Profile"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  padding: '0.35rem 0.7rem',
                  borderRadius: '8px',
                  maxWidth: '150px',
                  background: activeTab === 'profile' ? 'rgba(56, 189, 248, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                  border: activeTab === 'profile' ? '1px solid rgba(56, 189, 248, 0.4)' : '1px solid rgba(255, 255, 255, 0.1)',
                  fontSize: '0.82rem',
                  color: activeTab === 'profile' ? '#38bdf8' : '#f1f5f9',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease'
                }}
              >
                <User size={14} style={{ flexShrink: 0 }} color={activeTab === 'profile' ? '#38bdf8' : '#818cf8'} />
                <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user.username || user.name || user.email?.split('@')[0]}
                </span>
              </div>
              <button onClick={onLogout} title="Log Out" className="btn btn-secondary" style={{ padding: '0.4rem 0.6rem', flexShrink: 0 }}>
                <LogOut size={14} />
              </button>
            </div>
          ) : (
            <>
              <button
                onClick={() => onOpenAuth('login')}
                className="btn-ghost"
                style={{ fontSize: '0.85rem', padding: '0.45rem 0.7rem', whiteSpace: 'nowrap', color: '#94a3b8', cursor: 'pointer', border: 'none' }}
              >
                Sign In
              </button>
              <button
                onClick={() => onOpenAuth('signup')}
                className="btn btn-primary"
                style={{ fontSize: '0.82rem', padding: '0.48rem 0.95rem', whiteSpace: 'nowrap', borderRadius: '6px' }}
              >
                Create account
              </button>
            </>
          )}
        </div>

      </div>
    </header>
  );
}
