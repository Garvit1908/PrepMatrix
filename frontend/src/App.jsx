import React, { useState, useEffect, useCallback } from 'react';
import Navbar from './components/Navbar';
import LandingPage from './components/LandingPage';
import AuthModal from './components/AuthModal';
import MockInterviewRoom from './components/MockInterviewRoom';
import AtsMatcherRoom from './components/AtsMatcherRoom';
import ResumeVault from './components/ResumeVault';
import GitHubRepositories from './components/GitHubRepositories';
import InterviewHistory from './components/InterviewHistory';
import ProfileSection from './components/ProfileSection';
import { authApi, resumeApi, repositoryApi } from './services/api';
import { Sparkles } from 'lucide-react';

export default function App() {
  const [activeTab, setActiveTab] = useState('landing'); // 'landing' | 'interview' | 'ats' | 'resumes' | 'repos' | 'history'
  const [user, setUser] = useState(null);
  const [resumes, setResumes] = useState([]);
  const [repositories, setRepositories] = useState([]);
  const [detectedFromResumes, setDetectedFromResumes] = useState([]);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState('login');

  // Check existing session
  const checkAuth = useCallback(async () => {
    try {
      const res = await authApi.getMe();
      if (res.data?.success && res.data.user) {
        setUser(res.data.user);
      }
    } catch {
      setUser(null);
    }
  }, []);

  // Fetch user's resumes
  const fetchResumes = useCallback(async () => {
    try {
      const res = await resumeApi.getMyResumes();
      if (res.data?.success) {
        setResumes(res.data.resumes || []);
      }
    } catch (err) {
      console.warn('Failed to load resumes:', err);
    }
  }, []);

  // Fetch user's GitHub repositories + resume-detected links
  const fetchRepositories = useCallback(async () => {
    try {
      const res = await repositoryApi.list();
      if (res.data?.success) {
        setRepositories(res.data.repositories || []);
        setDetectedFromResumes(res.data.detectedFromResumes || []);
      }
    } catch (err) {
      console.warn('Failed to load repositories:', err);
    }
  }, []);

  useEffect(() => {
    let active = true;
    authApi
      .getMe()
      .then((res) => {
        if (active && res.data?.success && res.data.user) {
          setUser(res.data.user);
        }
      })
      .catch(() => {
        if (active) setUser(null);
      });

    // Re-verify session when page is restored from browser Back/Forward cache (bfcache)
    const handlePageShow = (event) => {
      if (event.persisted) {
        checkAuth();
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      active = false;
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [checkAuth]);

  useEffect(() => {
    if (!user) return undefined;
    let active = true;
    Promise.all([resumeApi.getMyResumes(), repositoryApi.list()])
      .then(([resRes, repoRes]) => {
        if (!active) return;
        if (resRes.data?.success) {
          setResumes(resRes.data.resumes || []);
        }
        if (repoRes.data?.success) {
          setRepositories(repoRes.data.repositories || []);
          setDetectedFromResumes(repoRes.data.detectedFromResumes || []);
        }
      })
      .catch((err) => {
        console.warn('Failed to hydrate workspace data:', err);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // Clear local session state even if network logout fails
    }
    localStorage.removeItem('prepmatrix_token');
    setUser(null);
    setResumes([]);
    setRepositories([]);
    setDetectedFromResumes([]);
    setActiveTab('landing');
  };

  const handleOpenAuth = (mode = 'login') => {
    setAuthModalMode(mode);
    setIsAuthModalOpen(true);
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      
      {/* Top Sticky Navbar */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        user={user}
        onOpenAuth={handleOpenAuth}
        onLogout={handleLogout}
        onTryDemo={() => {
          setActiveTab('landing');
          setTimeout(() => {
            document.getElementById('demo-section')?.scrollIntoView({ behavior: 'smooth' });
          }, 80);
        }}
      />

      {/* Active Tab View */}
      <main style={{ flex: 1 }}>
        {activeTab === 'landing' && (
          <LandingPage
            onLaunchInterview={() => setActiveTab('interview')}
            onLaunchAts={() => setActiveTab('ats')}
            onOpenAuth={handleOpenAuth}
            user={user}
          />
        )}

        {activeTab === 'interview' && (
          <MockInterviewRoom
            key={user ? (user._id || user.id || user.email) : 'anon'}
            user={user}
            resumes={resumes}
            repositories={repositories}
            onRequireAuth={() => setIsAuthModalOpen(true)}
            onRefreshResumes={fetchResumes}
            onOpenRepos={() => setActiveTab('repos')}
          />
        )}

        {activeTab === 'ats' && (
          <AtsMatcherRoom
            user={user}
            onRequireAuth={() => setIsAuthModalOpen(true)}
            onResumeUploaded={fetchResumes}
          />
        )}

        {activeTab === 'resumes' && (
          <ResumeVault
            user={user}
            resumes={resumes}
            onRequireAuth={() => setIsAuthModalOpen(true)}
            onRefreshResumes={fetchResumes}
            onSelectForInterview={() => {
              setActiveTab('interview');
            }}
            onOpenUpload={() => setActiveTab('ats')}
          />
        )}

        {activeTab === 'repos' && (
          <GitHubRepositories
            key={user ? (user._id || user.id || user.email) : 'anon'}
            user={user}
            resumes={resumes}
            repositories={repositories}
            detectedFromResumes={detectedFromResumes}
            onRefreshRepositories={fetchRepositories}
            onRequireAuth={() => setIsAuthModalOpen(true)}
            onStartCodeInterview={() => setActiveTab('interview')}
          />
        )}

        {activeTab === 'history' && (
          <InterviewHistory
            user={user}
            onRequireAuth={() => setIsAuthModalOpen(true)}
            onLaunchNew={() => setActiveTab('interview')}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileSection
            user={user}
            onUpdateUser={setUser}
            resumes={resumes}
            onNavigate={(tab) => setActiveTab(tab)}
            onRequireAuth={() => setIsAuthModalOpen(true)}
            onLogout={handleLogout}
          />
        )}
      </main>

      {/* Footer Matching Reference Site */}
      <footer style={{
        borderTop: '1px solid rgba(255, 255, 255, 0.06)',
        padding: '3rem 0 2.5rem',
        background: '#05070a',
        color: '#64748b',
        fontSize: '0.85rem'
      }}>
        <div className="container">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1.5rem', marginBottom: '2rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
              <div style={{
                width: '28px',
                height: '28px',
                borderRadius: '6px',
                background: 'linear-gradient(135deg, #4f46e5, #6366f1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <Sparkles size={16} color="#fff" />
              </div>
              <span style={{ fontSize: '1.15rem', fontWeight: 800, letterSpacing: '-0.03em', color: '#fff' }}>
                prepmatrix
              </span>
            </div>

            <div style={{ display: 'flex', gap: '1.75rem', flexWrap: 'wrap' }}>
              <button onClick={() => setActiveTab('landing')} className="btn-ghost" style={{ border: 'none', background: 'transparent', color: '#94a3b8', fontSize: '0.85rem', cursor: 'pointer' }}>How it works</button>
              <button onClick={() => setActiveTab('ats')} className="btn-ghost" style={{ border: 'none', background: 'transparent', color: '#94a3b8', fontSize: '0.85rem', cursor: 'pointer' }}>ATS Scanner</button>
              <button onClick={() => setActiveTab('interview')} className="btn-ghost" style={{ border: 'none', background: 'transparent', color: '#94a3b8', fontSize: '0.85rem', cursor: 'pointer' }}>Practice Room</button>
              <button onClick={() => setActiveTab('resumes')} className="btn-ghost" style={{ border: 'none', background: 'transparent', color: '#94a3b8', fontSize: '0.85rem', cursor: 'pointer' }}>Resume Vault</button>
              {user && (
                <button onClick={() => setActiveTab('profile')} className="btn-ghost" style={{ border: 'none', background: 'transparent', color: '#94a3b8', fontSize: '0.85rem', cursor: 'pointer' }}>Candidate Profile</button>
              )}
            </div>
          </div>

          <div style={{ borderTop: '1px solid rgba(255, 255, 255, 0.05)', paddingTop: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', fontSize: '0.78rem' }}>
            <div>
              © 2026 PrepMatrix. Engineered for high-impact technical careers.
            </div>
            <div style={{ color: '#475569' }}>
              Autonomous Technical Placement & AI Interview Engine
            </div>
          </div>
        </div>
      </footer>

      {/* Auth Modal */}
      <AuthModal
        key={isAuthModalOpen ? `auth-${authModalMode}` : 'auth-closed'}
        isOpen={isAuthModalOpen}
        initialMode={authModalMode}
        onClose={() => setIsAuthModalOpen(false)}
        onAuthSuccess={(loggedInUser) => {
          setUser(loggedInUser);
        }}
      />

    </div>
  );
}
