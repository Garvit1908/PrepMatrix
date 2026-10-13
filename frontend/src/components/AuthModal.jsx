import React, { useState, useEffect } from 'react';
import { X, Mail, Lock, User, ArrowRight, ShieldCheck, Loader2 } from 'lucide-react';
import { authApi } from '../services/api';

export default function AuthModal({ isOpen, initialMode = 'login', onClose, onAuthSuccess }) {
  const [mode, setMode] = useState(initialMode); // 'login' | 'signup' | 'otp'
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Form Fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [otp, setOtp] = useState('');

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError('');
      setSuccessMsg('');
    }
  }, [isOpen, initialMode]);

  // Google GSI Initialization
  useEffect(() => {
    if (!isOpen || mode === 'otp') return;

    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || '789986463679-96n081f35pc54f87c4n77re7c1nkoi4p.apps.googleusercontent.com';

    const initGoogle = () => {
      if (window.google?.accounts?.id) {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (response.credential) {
              try {
                setLoading(true);
                setError('');
                const res = await authApi.googleLogin(response.credential);
                if (res.data?.success) {
                  if (res.data.accessToken) {
                    localStorage.setItem('prepmatrix_token', res.data.accessToken);
                  }
                  onAuthSuccess(res.data.user);
                  onClose();
                }
              } catch (err) {
                setError(err.response?.data?.message || 'Google authentication failed');
              } finally {
                setLoading(false);
              }
            }
          }
        });

        const btnSlot = document.getElementById('google-btn-slot');
        if (btnSlot) {
          btnSlot.innerHTML = '';
          window.google.accounts.id.renderButton(btnSlot, {
            theme: 'filled_black',
            size: 'large',
            width: 380,
            text: mode === 'signup' ? 'signup_with' : 'signin_with',
            shape: 'rectangular',
            logo_alignment: 'left'
          });
        }
      }
    };

    if (window.google?.accounts?.id) {
      initGoogle();
    } else {
      const interval = setInterval(() => {
        if (window.google?.accounts?.id) {
          clearInterval(interval);
          initGoogle();
        }
      }, 150);
      return () => clearInterval(interval);
    }
  }, [isOpen, mode]);

  if (!isOpen) return null;

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await authApi.login({ email, password });
      if (res.data?.success) {
        if (res.data.accessToken) {
          localStorage.setItem('prepmatrix_token', res.data.accessToken);
        }
        onAuthSuccess(res.data.user);
        onClose();
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Login failed. Check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await authApi.signup({ email, password, username: name, name });
      if (res.data?.success) {
        setSuccessMsg('Account created! Enter the 6-digit verification code sent to your email.');
        setMode('otp');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Signup failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await authApi.verifyOtp({ email, otp });
      if (res.data?.success) {
        if (res.data.accessToken) {
          localStorage.setItem('prepmatrix_token', res.data.accessToken);
        }
        onAuthSuccess(res.data.user);
        onClose();
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Invalid or expired OTP code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      width: '100vw',
      height: '100vh',
      background: 'rgba(3, 7, 18, 0.85)',
      backdropFilter: 'blur(12px)',
      zIndex: 100,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '1.5rem'
    }}>
      <div className="glass-card" style={{ maxWidth: '440px', width: '100%', position: 'relative' }}>
        
        {/* Close Button */}
        <button
          onClick={onClose}
          style={{
            position: 'absolute',
            top: '1.25rem',
            right: '1.25rem',
            background: 'none',
            border: 'none',
            color: '#94a3b8',
            cursor: 'pointer'
          }}
        >
          <X size={20} />
        </button>

        {/* Modal Header */}
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <div style={{
            width: '46px',
            height: '46px',
            borderRadius: '12px',
            background: 'rgba(56, 189, 248, 0.1)',
            border: '1px solid rgba(56, 189, 248, 0.3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1rem',
            fontSize: '1.4rem'
          }}>
            ⚡
          </div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: '#fff', marginBottom: '0.4rem' }}>
            {mode === 'login' ? 'Sign In to PrepMatrix' : mode === 'signup' ? 'Create Candidate Account' : 'Verify Your Email'}
          </h2>
          <p style={{ fontSize: '0.85rem', color: '#94a3b8' }}>
            {mode === 'login' ? 'Access your AI mock interview records and ATS resume analysis' : mode === 'signup' ? 'Join the autonomous placement preparation engine' : `Enter the 6-digit OTP code sent to ${email}`}
          </p>
        </div>

        {/* Alerts */}
        {error && (
          <div style={{
            background: 'rgba(244, 63, 94, 0.15)',
            border: '1px solid rgba(244, 63, 94, 0.4)',
            color: '#fca5a5',
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            fontSize: '0.85rem',
            marginBottom: '1.25rem'
          }}>
            {error}
          </div>
        )}

        {successMsg && (
          <div style={{
            background: 'rgba(16, 185, 129, 0.15)',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            color: '#6ee7b7',
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            fontSize: '0.85rem',
            marginBottom: '1.25rem'
          }}>
            {successMsg}
          </div>
        )}

        {/* Google Authentication Slot */}
        {mode !== 'otp' && (
          <div style={{ marginBottom: '1.25rem' }}>
            <div
              id="google-btn-slot"
              style={{
                display: 'flex',
                justifyContent: 'center',
                minHeight: '44px',
                width: '100%',
                overflow: 'hidden',
                borderRadius: '8px'
              }}
            ></div>

            <div style={{ display: 'flex', alignItems: 'center', margin: '1.25rem 0 0.5rem', gap: '0.75rem' }}>
              <div style={{ flex: 1, height: '1px', background: 'rgba(255, 255, 255, 0.1)' }}></div>
              <span style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                or continue with email
              </span>
              <div style={{ flex: 1, height: '1px', background: 'rgba(255, 255, 255, 0.1)' }}></div>
            </div>
          </div>
        )}

        {/* FORM: LOGIN */}
        {mode === 'login' && (
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                Email Address
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="input-field"
                  style={{ paddingLeft: '2.5rem' }}
                />
                <Mail size={16} color="#64748b" style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)' }} />
              </div>
            </div>

            <div>
              <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                Password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="input-field"
                  style={{ paddingLeft: '2.5rem' }}
                />
                <Lock size={16} color="#64748b" style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)' }} />
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%', marginTop: '0.5rem' }}>
              {loading ? <Loader2 size={18} className="animate-spin" /> : <span>Sign In</span>}
            </button>

            <div style={{ textAlign: 'center', marginTop: '1rem', fontSize: '0.85rem', color: '#94a3b8' }}>
              Don't have an account?{' '}
              <span onClick={() => { setMode('signup'); setError(''); }} style={{ color: '#38bdf8', fontWeight: 600, cursor: 'pointer' }}>
                Sign Up
              </span>
            </div>
          </form>
        )}

        {/* FORM: SIGNUP */}
        {mode === 'signup' && (
          <form onSubmit={handleSignup} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                Full Name / Callsign
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="input-field"
                  style={{ paddingLeft: '2.5rem' }}
                />
                <User size={16} color="#64748b" style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)' }} />
              </div>
            </div>

            <div>
              <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                Email Address
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="input-field"
                  style={{ paddingLeft: '2.5rem' }}
                />
                <Mail size={16} color="#64748b" style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)' }} />
              </div>
            </div>

            <div>
              <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                Password (min 8 chars)
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="input-field"
                  style={{ paddingLeft: '2.5rem' }}
                />
                <Lock size={16} color="#64748b" style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)' }} />
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn btn-orange" style={{ width: '100%', marginTop: '0.5rem' }}>
              {loading ? <Loader2 size={18} className="animate-spin" /> : <span>Create Account</span>}
            </button>

            <div style={{ textAlign: 'center', marginTop: '1rem', fontSize: '0.85rem', color: '#94a3b8' }}>
              Already registered?{' '}
              <span onClick={() => { setMode('login'); setError(''); }} style={{ color: '#38bdf8', fontWeight: 600, cursor: 'pointer' }}>
                Sign In
              </span>
            </div>
          </form>
        )}

        {/* FORM: OTP VERIFICATION */}
        {mode === 'otp' && (
          <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <label style={{ fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                6-Digit Verification Code
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.trim())}
                  placeholder="123456"
                  className="input-field font-mono"
                  style={{ paddingLeft: '2.5rem', letterSpacing: '0.3em', fontSize: '1.2rem', textAlign: 'center' }}
                />
                <ShieldCheck size={18} color="#38bdf8" style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)' }} />
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%', marginTop: '0.5rem' }}>
              {loading ? <Loader2 size={18} className="animate-spin" /> : <span>Verify & Access Platform</span>}
            </button>

            <div style={{ textAlign: 'center', marginTop: '0.75rem', fontSize: '0.8rem', color: '#94a3b8' }}>
              Didn't receive code?{' '}
              <span 
                onClick={async () => {
                  try {
                    await authApi.resendOtp({ email });
                    setSuccessMsg('A new OTP has been dispatched to your email.');
                  } catch (e) {
                    setError('Cooldown active. Please wait 60 seconds.');
                  }
                }} 
                style={{ color: '#f97316', cursor: 'pointer', fontWeight: 600 }}
              >
                Resend OTP
              </span>
            </div>
          </form>
        )}

      </div>
    </div>
  );
}
