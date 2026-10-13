import React, { useState, useEffect } from 'react';
import {
  User,
  Mail,
  CheckCircle2,
  Briefcase,
  Award,
  FileText,
  History,
  ArrowRight,
  Save,
  LogOut,
  Sparkles,
  Loader2,
  AlertCircle,
  Plus,
  X,
  ExternalLink
} from 'lucide-react';
import { authApi, interviewApi } from '../services/api';

const GithubIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22" />
  </svg>
);

const LinkedinIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
    <rect x="2" y="9" width="4" height="12" />
    <circle cx="4" cy="4" r="2" />
  </svg>
);

export default function ProfileSection({
  user,
  onUpdateUser,
  resumes = [],
  onNavigate,
  onRequireAuth,
  onLogout
}) {
  // If not logged in, prompt auth
  if (!user) {
    return (
      <div style={{ padding: '4rem 0 6rem' }}>
        <div className="container">
          <div className="glass-card" style={{ maxWidth: '520px', margin: '0 auto', textAlign: 'center', padding: '3.5rem 2rem' }}>
            <div style={{
              width: '64px',
              height: '64px',
              borderRadius: '16px',
              background: 'rgba(56, 189, 248, 0.1)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 1.5rem'
            }}>
              <User size={32} color="#38bdf8" />
            </div>
            <h2 style={{ fontSize: '1.6rem', fontWeight: 800, marginBottom: '0.6rem' }}>
              Candidate Profile
            </h2>
            <p style={{ color: '#94a3b8', fontSize: '0.95rem', lineHeight: 1.6, marginBottom: '2rem' }}>
              Please sign in to access your candidate profile, manage your career goals, and review your practice scores.
            </p>
            <button onClick={onRequireAuth} className="btn btn-primary" style={{ width: '100%', padding: '0.85rem' }}>
              Sign In to Your Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Profile Form State
  const [username, setUsername] = useState(user.username || '');
  const [targetRole, setTargetRole] = useState(user.targetRole || 'Full Stack Engineer');
  const [bio, setBio] = useState(user.bio || '');
  const [githubUrl, setGithubUrl] = useState(user.githubUrl || '');
  const [linkedinUrl, setLinkedinUrl] = useState(user.linkedinUrl || '');
  const [skills, setSkills] = useState(Array.isArray(user.skills) ? user.skills : []);
  const [newSkillInput, setNewSkillInput] = useState('');

  // Status & Feedback States
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSuccessMsg, setProfileSuccessMsg] = useState('');
  const [profileErrorMsg, setProfileErrorMsg] = useState('');

  // Stats State
  const [interviewStats, setInterviewStats] = useState({
    totalInterviews: 0,
    averageScore: 0,
    loading: true
  });

  // Sync state when user prop updates
  useEffect(() => {
    if (user) {
      setUsername(user.username || '');
      setTargetRole(user.targetRole || 'Full Stack Engineer');
      setBio(user.bio || '');
      setGithubUrl(user.githubUrl || '');
      setLinkedinUrl(user.linkedinUrl || '');
      setSkills(Array.isArray(user.skills) ? user.skills : []);
    }
  }, [user]);

  // Fetch interview records for candidate stats
  useEffect(() => {
    let isMounted = true;
    const loadInterviewStats = async () => {
      try {
        const res = await interviewApi.getMyInterviews();
        if (isMounted && res.data?.success) {
          const list = res.data.interviews || [];
          const completed = list.filter(i => i.status === 'completed' && i.finalReport?.averageScore !== undefined);
          const avg = completed.length > 0
            ? Math.round(completed.reduce((acc, curr) => acc + (curr.finalReport?.averageScore || 0), 0) / completed.length)
            : 0;

          setInterviewStats({
            totalInterviews: list.length,
            averageScore: avg,
            loading: false
          });
        }
      } catch (e) {
        if (isMounted) setInterviewStats(prev => ({ ...prev, loading: false }));
      }
    };
    loadInterviewStats();
    return () => { isMounted = false; };
  }, []);

  // Handle Profile Update
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setProfileErrorMsg('');
    setProfileSuccessMsg('');
    setSavingProfile(true);

    try {
      const res = await authApi.updateProfile({
        username,
        targetRole,
        bio,
        githubUrl,
        linkedinUrl,
        skills
      });

      if (res.data?.success && res.data.user) {
        onUpdateUser(res.data.user);
        setProfileSuccessMsg('Profile updated successfully!');
        setTimeout(() => setProfileSuccessMsg(''), 4000);
      } else {
        setProfileErrorMsg(res.data?.message || 'Failed to update profile');
      }
    } catch (err) {
      setProfileErrorMsg(err.response?.data?.message || 'Failed to update profile');
    } finally {
      setSavingProfile(false);
    }
  };

  // Handle Skill Tag Addition
  const handleAddSkill = (e) => {
    e.preventDefault();
    const trimmed = newSkillInput.trim();
    if (trimmed && !skills.includes(trimmed)) {
      setSkills([...skills, trimmed]);
      setNewSkillInput('');
    }
  };

  const handleRemoveSkill = (skillToRemove) => {
    setSkills(skills.filter(s => s !== skillToRemove));
  };

  const memberSince = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    : 'Recently';

  const avatarInitial = (user.username || user.email || 'U')[0].toUpperCase();

  return (
    <div style={{ padding: '2rem 0 5rem' }}>
      <div className="container" style={{ maxWidth: '1060px' }}>

        {/* 1. HERO IDENTITY CARD */}
        <div className="glass-card" style={{
          position: 'relative',
          overflow: 'hidden',
          marginBottom: '2rem',
          padding: '2.5rem',
          border: '1px solid rgba(56, 189, 248, 0.2)',
          background: 'radial-gradient(ellipse at top left, rgba(14, 116, 144, 0.15), rgba(15, 23, 42, 0.85))'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1.5rem' }}>
            
            {/* Left: Avatar & Candidate Info */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '1.5rem' }}>
              <div style={{
                width: '76px',
                height: '76px',
                borderRadius: '20px',
                background: 'linear-gradient(135deg, #0284c7, #6366f1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '2rem',
                fontWeight: 800,
                color: '#fff',
                boxShadow: '0 0 25px rgba(56, 189, 248, 0.35)',
                border: '2px solid rgba(255, 255, 255, 0.2)'
              }}>
                {avatarInitial}
              </div>

              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
                  <h1 style={{ fontSize: '1.85rem', fontWeight: 800, color: '#f8fafc', margin: 0, letterSpacing: '-0.02em' }}>
                    {user.username}
                  </h1>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap', color: '#94a3b8', fontSize: '0.88rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <Mail size={14} color="#64748b" />
                    <span>{user.email}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <Briefcase size={14} color="#38bdf8" />
                    <span style={{ color: '#cbd5e1', fontWeight: 600 }}>{targetRole}</span>
                  </div>
                  <div style={{ color: '#64748b', fontSize: '0.8rem' }}>
                    Member since {memberSince}
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Quick Action Logout Button */}
            <button
              onClick={onLogout}
              className="btn btn-secondary"
              style={{
                fontSize: '0.85rem',
                padding: '0.6rem 1rem',
                borderColor: 'rgba(239, 68, 68, 0.3)',
                color: '#fca5a5'
              }}
            >
              <LogOut size={15} /> Log Out
            </button>

          </div>
        </div>

        {/* 2. ACTIVITY & READINESS STATS */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '1.25rem',
          marginBottom: '2rem'
        }}>
          
          {/* Card 1: Resumes */}
          <div
            onClick={() => onNavigate('resumes')}
            className="glass-card"
            style={{
              padding: '1.25rem 1.5rem',
              cursor: 'pointer',
              transition: 'transform 0.2s, border-color 0.2s',
              border: '1px solid rgba(255, 255, 255, 0.08)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <span style={{ fontSize: '0.8rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Resume Vault
              </span>
              <FileText size={18} color="#38bdf8" />
            </div>
            <div style={{ fontSize: '2rem', fontWeight: 800, color: '#f8fafc', lineHeight: 1 }}>
              {resumes.length}
            </div>
            <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <span>View uploaded profiles</span>
              <ArrowRight size={12} />
            </div>
          </div>

          {/* Card 2: Mock Interviews */}
          <div
            onClick={() => onNavigate('history')}
            className="glass-card"
            style={{
              padding: '1.25rem 1.5rem',
              cursor: 'pointer',
              transition: 'transform 0.2s, border-color 0.2s',
              border: '1px solid rgba(255, 255, 255, 0.08)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <span style={{ fontSize: '0.8rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Interviews Taken
              </span>
              <History size={18} color="#34d399" />
            </div>
            <div style={{ fontSize: '2rem', fontWeight: 800, color: '#f8fafc', lineHeight: 1 }}>
              {interviewStats.loading ? '—' : interviewStats.totalInterviews}
            </div>
            <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <span>Review interview history</span>
              <ArrowRight size={12} />
            </div>
          </div>

          {/* Card 3: Avg STAR Score */}
          <div
            onClick={() => onNavigate('interview')}
            className="glass-card"
            style={{
              padding: '1.25rem 1.5rem',
              cursor: 'pointer',
              transition: 'transform 0.2s, border-color 0.2s',
              border: '1px solid rgba(255, 255, 255, 0.08)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <span style={{ fontSize: '0.8rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Avg STAR Score
              </span>
              <Award size={18} color="#fbbf24" />
            </div>
            <div style={{
              fontSize: '2rem',
              fontWeight: 800,
              lineHeight: 1,
              color: interviewStats.averageScore >= 70 ? '#34d399' : (interviewStats.averageScore > 0 ? '#fb923c' : '#94a3b8')
            }}>
              {interviewStats.loading ? '—' : (interviewStats.averageScore > 0 ? `${interviewStats.averageScore}/100` : 'No drills')}
            </div>
            <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <span>Launch practice room</span>
              <ArrowRight size={12} />
            </div>
          </div>

        </div>

        {/* 3. MAIN EDIT PROFILE GRID */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '2rem' }}>

          {/* LEFT: Career & Profile Details */}
          <div className="glass-card" style={{ padding: '2rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '1.5rem', borderBottom: '1px solid rgba(255, 255, 255, 0.08)', paddingBottom: '1rem' }}>
              <Briefcase size={20} color="#38bdf8" />
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>Career Preferences & Info</h2>
            </div>

            {profileSuccessMsg && (
              <div style={{
                background: 'rgba(16, 185, 129, 0.15)',
                border: '1px solid rgba(16, 185, 129, 0.4)',
                color: '#34d399',
                padding: '0.75rem 1rem',
                borderRadius: '8px',
                marginBottom: '1.25rem',
                fontSize: '0.88rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}>
                <CheckCircle2 size={16} />
                <span>{profileSuccessMsg}</span>
              </div>
            )}

            {profileErrorMsg && (
              <div style={{
                background: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                color: '#fca5a5',
                padding: '0.75rem 1rem',
                borderRadius: '8px',
                marginBottom: '1.25rem',
                fontSize: '0.88rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}>
                <AlertCircle size={16} />
                <span>{profileErrorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSaveProfile}>
              
              {/* Username */}
              <div style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#cbd5e1', marginBottom: '0.4rem' }}>
                  Candidate Full Name / Username
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="input-field"
                  placeholder="e.g. Alex Morgan"
                />
              </div>

              {/* Target Role */}
              <div style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#cbd5e1', marginBottom: '0.4rem' }}>
                  Target Engineering Role
                </label>
                <select
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  className="select-field"
                >
                  <option value="Full Stack Engineer">Full Stack Engineer (Node.js & React)</option>
                  <option value="Backend Systems Engineer">Backend Systems Engineer (Microservices & DBs)</option>
                  <option value="Frontend Engineer">Frontend Engineer (React & Modern UI)</option>
                  <option value="AI / ML Engineer">AI / ML Engineer (LLMs & RAG Systems)</option>
                  <option value="Cloud & DevOps Engineer">Cloud & DevOps Engineer (Docker & Kubernetes)</option>
                  <option value="Mobile Engineer">Mobile Engineer (React Native & Flutter)</option>
                </select>
              </div>

              {/* Bio */}
              <div style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#cbd5e1', marginBottom: '0.4rem' }}>
                  Professional Summary / Bio
                </label>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="textarea-field"
                  placeholder="Briefly describe your background, core strengths, and what roles you are actively seeking..."
                />
              </div>

              {/* Social URLs */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', fontWeight: 600, color: '#cbd5e1', marginBottom: '0.4rem' }}>
                    <GithubIcon size={14} /> GitHub Profile
                  </label>
                  <input
                    type="url"
                    value={githubUrl}
                    onChange={(e) => setGithubUrl(e.target.value)}
                    className="input-field"
                    placeholder="https://github.com/username"
                  />
                </div>
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', fontWeight: 600, color: '#cbd5e1', marginBottom: '0.4rem' }}>
                    <LinkedinIcon size={14} /> LinkedIn Profile
                  </label>
                  <input
                    type="url"
                    value={linkedinUrl}
                    onChange={(e) => setLinkedinUrl(e.target.value)}
                    className="input-field"
                    placeholder="https://linkedin.com/in/username"
                  />
                </div>
              </div>

              {/* Skills Tags */}
              <div style={{ marginBottom: '1.75rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#cbd5e1', marginBottom: '0.4rem' }}>
                  Core Technical Skills & Stack
                </label>
                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.65rem' }}>
                  <input
                    type="text"
                    value={newSkillInput}
                    onChange={(e) => setNewSkillInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddSkill(e); } }}
                    className="input-field"
                    placeholder="Add a skill (e.g. Redis, Docker, TypeScript)..."
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    onClick={handleAddSkill}
                    className="btn btn-secondary"
                    style={{ padding: '0.6rem 0.9rem' }}
                  >
                    <Plus size={16} /> Add
                  </button>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', minHeight: '36px' }}>
                  {skills.length === 0 ? (
                    <span style={{ fontSize: '0.8rem', color: '#64748b', fontStyle: 'italic' }}>
                      No skills added yet. Add skills to personalize mock questions.
                    </span>
                  ) : (
                    skills.map((skill, idx) => (
                      <span
                        key={idx}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.35rem',
                          background: 'rgba(56, 189, 248, 0.12)',
                          border: '1px solid rgba(56, 189, 248, 0.28)',
                          color: '#38bdf8',
                          padding: '0.2rem 0.55rem',
                          borderRadius: '6px',
                          fontSize: '0.82rem',
                          fontWeight: 500
                        }}
                      >
                        {skill}
                        <button
                          type="button"
                          onClick={() => handleRemoveSkill(skill)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: '#94a3b8',
                            cursor: 'pointer',
                            padding: 0,
                            display: 'flex',
                            alignItems: 'center'
                          }}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))
                  )}
                </div>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={savingProfile}
                className="btn btn-primary"
                style={{ width: '100%', padding: '0.85rem' }}
              >
                {savingProfile ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    <span>Saving Changes...</span>
                  </>
                ) : (
                  <>
                    <Save size={18} />
                    <span>Save Profile Changes</span>
                  </>
                )}
              </button>

            </form>
          </div>

          {/* RIGHT: Quick Workspace Navigation */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>

            {/* Quick Workspace Shortcuts */}
            <div className="glass-card" style={{ padding: '1.75rem' }}>
              <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#f8fafc', marginBottom: '1rem' }}>
                Quick Workspace Navigation
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                
                <button
                  onClick={() => onNavigate('interview')}
                  className="btn-ghost"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.75rem 1rem',
                    borderRadius: '8px',
                    background: 'rgba(255, 255, 255, 0.03)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    color: '#e2e8f0',
                    textAlign: 'left',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <Sparkles size={16} color="#38bdf8" />
                    <span>Practice Room (Adaptive Technical Drill)</span>
                  </div>
                  <ArrowRight size={14} color="#64748b" />
                </button>

                <button
                  onClick={() => onNavigate('ats')}
                  className="btn-ghost"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.75rem 1rem',
                    borderRadius: '8px',
                    background: 'rgba(255, 255, 255, 0.03)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    color: '#e2e8f0',
                    textAlign: 'left',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <Award size={16} color="#fbbf24" />
                    <span>ATS Resume & Job Description Matcher</span>
                  </div>
                  <ArrowRight size={14} color="#64748b" />
                </button>

                <button
                  onClick={() => onNavigate('resumes')}
                  className="btn-ghost"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.75rem 1rem',
                    borderRadius: '8px',
                    background: 'rgba(255, 255, 255, 0.03)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    color: '#e2e8f0',
                    textAlign: 'left',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <FileText size={16} color="#34d399" />
                    <span>Resume Vault (Manage Uploaded Resumes)</span>
                  </div>
                  <ArrowRight size={14} color="#64748b" />
                </button>

                <button
                  onClick={() => onNavigate('history')}
                  className="btn-ghost"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.75rem 1rem',
                    borderRadius: '8px',
                    background: 'rgba(255, 255, 255, 0.03)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    color: '#e2e8f0',
                    textAlign: 'left',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <History size={16} color="#a855f7" />
                    <span>Interview History & STAR Scorecards</span>
                  </div>
                  <ArrowRight size={14} color="#64748b" />
                </button>

              </div>
            </div>

          </div>

        </div>

      </div>
    </div>
  );
}
