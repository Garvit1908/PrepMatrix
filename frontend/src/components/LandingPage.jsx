import React, { useState } from 'react';
import { ArrowRight, UploadCloud, Terminal, Award, ChevronDown, ChevronUp, Loader2, Target } from 'lucide-react';
import { resumeApi } from '../services/api';

export default function LandingPage({ onLaunchInterview, onLaunchAts, onOpenAuth, user }) {
  // Demo Ingest State
  const [demoFile, setDemoFile] = useState(null);
  const [demoJd, setDemoJd] = useState('');
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoResult, setDemoResult] = useState(null);
  const [demoError, setDemoError] = useState('');

  // FAQ Accordion State
  const [openFaq, setOpenFaq] = useState(0);

  const handleDemoFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      if (f.type !== 'application/pdf') {
        setDemoError('Please upload a valid PDF document.');
        return;
      }
      setDemoFile(f);
      setDemoError('');
    }
  };

  const handleRunDemoAnalysis = async (e) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!demoFile) {
      setDemoError('Please select a PDF resume file.');
      return;
    }

    setDemoError('');
    setDemoLoading(true);

    try {
      const targetJd = demoJd.trim() || 'Senior Full Stack & AI Systems Engineer (APIs, Architecture, Cloud)';
      const uploadRes = await resumeApi.uploadResume(demoFile, targetJd);
      if (uploadRes.data?.success) {
        const resumeId = uploadRes.data.resume.id;
        const scoreRes = await resumeApi.analyzeAtsScore(resumeId, targetJd);
        if (scoreRes.data?.success) {
          setDemoResult(scoreRes.data.analysis);
        }
      }
    } catch (err) {
      setDemoError(err.response?.data?.message || 'Failed to analyze resume. Ensure your PDF has selectable text.');
    } finally {
      setDemoLoading(false);
    }
  };

  const FAQS = [
    {
      q: "Can I test and optimize my resume against specific job descriptions before applying?",
      a: "Yes! Paste any target job description to receive an intelligent semantic ATS match score, identify missing technical competencies, and get actionable recommendations to strengthen your application."
    },
    {
      q: "Can I practice live mock interviews tailored directly to my resume projects?",
      a: "Yes! PrepMatrix acts like a seasoned Staff Engineer, analyzing your past projects and system designs, asking realistic technical follow-ups, and scoring your answers using the STAR method."
    },
    {
      q: "Can I customize the interview difficulty for different seniority levels?",
      a: "Yes. Whether you are aiming for Junior Developer fundamentals, Senior Full-Stack architecture, or Staff Engineer distributed system trade-offs, the interview engine calibrates to your target level."
    },
    {
      q: "Can I use PrepMatrix for both Software Engineering and Product roles?",
      a: "Yes! While optimized for engineering (Full-Stack, Backend, AI/ML, DevOps), our AI adapts to any technical job description you provide."
    }
  ];

  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      
      {/* =========================================================
         1. HERO SECTION (Exact Reference Reproduction)
         ========================================================= */}
      <section style={{ padding: '4.5rem 0 5rem', position: 'relative' }}>
        <div className="container" style={{ display: 'grid', gridTemplateColumns: '1.1fr 0.9fr', gap: '3.5rem', alignItems: 'center' }}>
          
          {/* Left Column: Copywriting & CTAs */}
          <div>
            {/* Monospace Badge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '1.25rem' }}>
              <span style={{ width: '16px', height: '2px', background: '#38bdf8', display: 'inline-block' }}></span>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: '0.78rem', color: '#38bdf8', letterSpacing: '0.15em', fontWeight: 600 }}>
                CAREER CLARITY, UNLOCKED
              </span>
            </div>

            {/* Giant Headline */}
            <h1 style={{
              fontSize: 'clamp(2.8rem, 5.5vw, 4.2rem)',
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: '-0.035em',
              color: '#ffffff',
              marginBottom: '1.5rem'
            }}>
              Turn your<br />
              resume into your<br />
              <span className="text-gradient-cyan">next</span><br />
              <span className="text-gradient-cyan">opportunity.</span>
            </h1>

            {/* Subhead */}
            <p style={{
              fontSize: '1.1rem',
              color: '#94a3b8',
              lineHeight: 1.6,
              maxWidth: '480px',
              marginBottom: '2rem'
            }}>
              PrepMatrix finds the gaps between where you are and where you want to go — then gives you a clear plan to close them.
            </p>

            {/* CTAs */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', marginBottom: '2.5rem', flexWrap: 'wrap' }}>
              <button
                onClick={() => {
                  const elem = document.getElementById('demo-section');
                  elem?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="btn btn-primary"
                style={{ padding: '0.85rem 1.75rem', fontSize: '1rem', borderRadius: '8px' }}
              >
                <span>See my match</span>
                <ArrowRight size={18} />
              </button>
              <button
                onClick={() => {
                  const elem = document.getElementById('how-it-works');
                  elem?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="btn btn-secondary"
                style={{ padding: '0.85rem 1.5rem', fontSize: '1rem', borderRadius: '8px' }}
              >
                <span>How it works</span>
              </button>
            </div>

          </div>

          {/* Right Column: Floating Glassmorphic Hero Card Mockup */}
          <div style={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
            
            {/* Ambient Radial Halo */}
            <div style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: '420px',
              height: '420px',
              background: 'radial-gradient(circle, rgba(99, 102, 241, 0.22) 0%, rgba(7, 9, 14, 0) 70%)',
              pointerEvents: 'none',
              zIndex: 0
            }}></div>

            {/* Main Center Card (Your Career Map) */}
            <div className="glass-card animate-float" style={{
              maxWidth: '360px',
              width: '100%',
              padding: '1.75rem',
              background: 'rgba(15, 20, 34, 0.9)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              borderRadius: '16px',
              position: 'relative',
              zIndex: 2,
              boxShadow: '0 30px 60px rgba(0, 0, 0, 0.6)'
            }}>
              
              {/* Window dots */}
              <div style={{ display: 'flex', gap: '4px', marginBottom: '1.25rem' }}>
                <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#64748b' }}></div>
                <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#64748b' }}></div>
                <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#64748b' }}></div>
              </div>

              <div style={{ fontFamily: 'JetBrains Mono', fontSize: '0.7rem', color: '#38bdf8', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: '0.25rem' }}>
                YOUR CAREER MAP
              </div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#fff', marginBottom: '0.2rem' }}>
                Alex Morgan
              </div>
              <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginBottom: '1.25rem' }}>
                Full Stack & AI Engineer • 4 years
              </div>

              {/* Skeleton lines */}
              <div style={{ height: '8px', background: 'rgba(255, 255, 255, 0.08)', borderRadius: '4px', width: '85%', marginBottom: '8px' }}></div>
              <div style={{ height: '8px', background: 'rgba(255, 255, 255, 0.05)', borderRadius: '4px', width: '60%', marginBottom: '1.5rem' }}></div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>EXPERIENCE</span>
                <span style={{ fontSize: '0.72rem', color: '#64748b', fontFamily: 'JetBrains Mono' }}>01</span>
              </div>
              <div style={{ height: '6px', background: 'rgba(255, 255, 255, 0.06)', borderRadius: '4px', width: '100%', marginBottom: '6px' }}></div>
              <div style={{ height: '6px', background: 'rgba(255, 255, 255, 0.04)', borderRadius: '4px', width: '75%', marginBottom: '1.25rem' }}></div>

              {/* Strength found green box */}
              <div style={{
                background: 'rgba(16, 185, 129, 0.1)',
                border: '1px solid rgba(16, 185, 129, 0.25)',
                borderRadius: '8px',
                padding: '0.65rem 0.85rem'
              }}>
                <div style={{ fontSize: '0.72rem', color: '#34d399', fontWeight: 700, textTransform: 'uppercase' }}>
                  Strength found
                </div>
                <div style={{ fontSize: '0.85rem', color: '#e2e8f0', fontWeight: 600 }}>
                  Distributed Systems & Cloud Architecture
                </div>
              </div>

            </div>

            {/* Offset Floating Badge Top-Right: ROLE MATCH 84% */}
            <div style={{
              position: 'absolute',
              top: '-15px',
              right: '-15px',
              background: 'rgba(13, 18, 30, 0.95)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              borderRadius: '12px',
              padding: '1rem 1.25rem',
              boxShadow: '0 20px 40px rgba(0, 0, 0, 0.5)',
              zIndex: 3,
              minWidth: '150px'
            }}>
              <div style={{ fontSize: '0.68rem', color: '#94a3b8', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: '0.2rem' }}>
                ROLE MATCH
              </div>
              <div style={{ fontSize: '2rem', fontWeight: 900, color: '#34d399', fontFamily: 'JetBrains Mono', lineHeight: 1 }}>
                84<span style={{ fontSize: '1.2rem' }}>%</span>
              </div>
              <div style={{ width: '100%', height: '4px', background: 'rgba(255, 255, 255, 0.08)', borderRadius: '2px', margin: '0.5rem 0 0.35rem', overflow: 'hidden' }}>
                <div style={{ width: '84%', height: '100%', background: '#10b981', borderRadius: '2px' }}></div>
              </div>
              <div style={{ fontSize: '0.75rem', color: '#cbd5e1' }}>
                Staff AI Engineer
              </div>
            </div>

            {/* Offset Floating Badge Bottom-Right: ONE INSIGHT */}
            <div style={{
              position: 'absolute',
              bottom: '-20px',
              right: '-25px',
              background: 'rgba(13, 18, 30, 0.95)',
              border: '1px solid rgba(249, 115, 22, 0.35)',
              borderRadius: '12px',
              padding: '0.85rem 1rem',
              boxShadow: '0 20px 40px rgba(0, 0, 0, 0.5)',
              zIndex: 3,
              display: 'flex',
              alignItems: 'center',
              gap: '0.75rem',
              maxWidth: '220px'
            }}>
              <div style={{
                width: '28px',
                height: '28px',
                borderRadius: '6px',
                background: 'rgba(249, 115, 22, 0.15)',
                color: '#f97316',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}>
                ⚡
              </div>
              <div>
                <div style={{ fontSize: '0.7rem', color: '#f97316', fontWeight: 700, textTransform: 'uppercase' }}>
                  One insight
                </div>
                <div style={{ fontSize: '0.78rem', color: '#e2e8f0', lineHeight: 1.3 }}>
                  Quantify latency and WebRTC connection rates.
                </div>
              </div>
            </div>

          </div>

        </div>
      </section>


      {/* =========================================================
         2. HOW IT WORKS WORKFLOW ("The 4-Step Candidate Pipeline")
         ========================================================= */}
      <section id="how-it-works" style={{
        padding: '5.5rem 0',
        borderTop: '1px solid rgba(255, 255, 255, 0.06)',
        background: 'linear-gradient(180deg, rgba(7, 9, 14, 0.95) 0%, rgba(13, 18, 32, 0.6) 50%, rgba(7, 9, 14, 0.95) 100%)',
        position: 'relative'
      }}>
        {/* Subtle Ambient Glow */}
        <div style={{
          position: 'absolute',
          top: '20%',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '600px',
          height: '250px',
          background: 'radial-gradient(ellipse, rgba(99, 102, 241, 0.12) 0%, transparent 70%)',
          pointerEvents: 'none',
          zIndex: 0
        }} />

        <div className="container" style={{ position: 'relative', zIndex: 1 }}>
          
          {/* Header */}
          <div style={{ textAlign: 'center', marginBottom: '3.5rem' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem' }}>
              <span className="badge badge-indigo">
                <span>⚡</span> END-TO-END WORKFLOW
              </span>
            </div>
            <h2 style={{
              fontSize: 'clamp(2.2rem, 4vw, 3rem)',
              fontWeight: 800,
              color: '#ffffff',
              letterSpacing: '-0.025em',
              marginBottom: '0.85rem'
            }}>
              How PrepMatrix Works
            </h2>
            <p style={{
              color: '#94a3b8',
              fontSize: '1.05rem',
              maxWidth: '640px',
              margin: '0 auto',
              lineHeight: 1.6
            }}>
              From parsing your technical background to real-time STAR scoring, here is how PrepMatrix transforms your interview readiness in 4 streamlined steps.
            </p>
          </div>

          {/* 4 Process Cards */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
            gap: '1.5rem',
            position: 'relative'
          }}>

            {/* Step 1 */}
            <div className="glass-card" style={{
              padding: '2rem 1.75rem',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              position: 'relative',
              overflow: 'hidden'
            }}>
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '3px',
                background: 'linear-gradient(90deg, #38bdf8, transparent)'
              }} />
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
                  <div style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(56, 189, 248, 0.12)',
                    border: '1px solid rgba(56, 189, 248, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}>
                    <UploadCloud size={22} color="#38bdf8" />
                  </div>
                  <span className="badge badge-cyan" style={{ fontSize: '0.7rem' }}>
                    STEP 01
                  </span>
                </div>

                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#fff', marginBottom: '0.65rem' }}>
                  Upload & Parse Resume
                </h3>
                <p style={{ color: '#94a3b8', fontSize: '0.88rem', lineHeight: 1.6, marginBottom: '1.5rem' }}>
                  Upload your PDF resume. Our parsing engine automatically structures your technical stack, architecture decisions, frameworks, and quantified accomplishments.
                </p>
              </div>

              {/* Step 1 Micro-Preview */}
              <div style={{
                background: 'rgba(7, 9, 14, 0.75)',
                border: '1px solid rgba(255, 255, 255, 0.06)',
                borderRadius: '10px',
                padding: '0.85rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                  <span style={{ fontSize: '0.75rem', color: '#e2e8f0', fontWeight: 600 }}>📄 resume_v2.pdf</span>
                  <span style={{ fontSize: '0.68rem', color: '#34d399', fontWeight: 700 }}>✓ PARSED</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                  <span style={{ fontSize: '0.68rem', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>React</span>
                  <span style={{ fontSize: '0.68rem', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>Node.js</span>
                  <span style={{ fontSize: '0.68rem', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>Redis</span>
                  <span style={{ fontSize: '0.68rem', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>System Design</span>
                </div>
              </div>
            </div>

            {/* Step 2 */}
            <div className="glass-card" style={{
              padding: '2rem 1.75rem',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              border: '1px solid rgba(99, 102, 241, 0.25)',
              position: 'relative',
              overflow: 'hidden'
            }}>
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '3px',
                background: 'linear-gradient(90deg, #818cf8, transparent)'
              }} />
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
                  <div style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(99, 102, 241, 0.12)',
                    border: '1px solid rgba(99, 102, 241, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}>
                    <Target size={22} color="#818cf8" />
                  </div>
                  <span className="badge badge-indigo" style={{ fontSize: '0.7rem' }}>
                    STEP 02
                  </span>
                </div>

                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#fff', marginBottom: '0.65rem' }}>
                  Semantic ATS Gap Audit
                </h3>
                <p style={{ color: '#94a3b8', fontSize: '0.88rem', lineHeight: 1.6, marginBottom: '1.5rem' }}>
                  Paste a target job description. Our vector engine computes semantic alignment, flags missing technical keywords, and provides bullet-point rewrite suggestions.
                </p>
              </div>

              {/* Step 2 Micro-Preview */}
              <div style={{
                background: 'rgba(7, 9, 14, 0.75)',
                border: '1px solid rgba(255, 255, 255, 0.06)',
                borderRadius: '10px',
                padding: '0.85rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                  <span style={{ fontSize: '0.75rem', color: '#e2e8f0', fontWeight: 600 }}>ATS Match Score</span>
                  <span style={{ fontSize: '0.75rem', color: '#38bdf8', fontWeight: 800, fontFamily: 'JetBrains Mono' }}>84%</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                  <span style={{ fontSize: '0.68rem', background: 'rgba(244, 63, 94, 0.15)', color: '#fca5a5', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>Missing: Kafka</span>
                  <span style={{ fontSize: '0.68rem', background: 'rgba(244, 63, 94, 0.15)', color: '#fca5a5', padding: '0.15rem 0.45rem', borderRadius: '4px' }}>Missing: Docker</span>
                </div>
              </div>
            </div>

            {/* Step 3 */}
            <div className="glass-card" style={{
              padding: '2rem 1.75rem',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              position: 'relative',
              overflow: 'hidden'
            }}>
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '3px',
                background: 'linear-gradient(90deg, #10b981, transparent)'
              }} />
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
                  <div style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}>
                    <Terminal size={22} color="#10b981" />
                  </div>
                  <span className="badge badge-emerald" style={{ fontSize: '0.7rem' }}>
                    STEP 03
                  </span>
                </div>

                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#fff', marginBottom: '0.65rem' }}>
                  Adaptive Mock Interview Drill
                </h3>
                <p style={{ color: '#94a3b8', fontSize: '0.88rem', lineHeight: 1.6, marginBottom: '1.5rem' }}>
                  Launch an AI practice room. The AI roleplays as a Staff Engineer, generating dynamic questions based directly on your projects and probing architectural trade-offs.
                </p>
              </div>

              {/* Step 3 Micro-Preview */}
              <div style={{
                background: 'rgba(7, 9, 14, 0.75)',
                border: '1px solid rgba(255, 255, 255, 0.06)',
                borderRadius: '10px',
                padding: '0.85rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                  <span style={{ fontSize: '0.72rem', color: '#34d399', fontWeight: 700 }}>AI STAFF INTERVIEWER</span>
                  <span style={{ fontSize: '0.68rem', color: '#94a3b8' }}>Turn 1/3</span>
                </div>
                <div style={{ fontSize: '0.73rem', color: '#cbd5e1', lineHeight: 1.4, fontStyle: 'italic' }}>
                  "How did you handle cache stampedes when scaling Redis to 50k QPS?"
                </div>
              </div>
            </div>

            {/* Step 4 */}
            <div className="glass-card" style={{
              padding: '2rem 1.75rem',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              border: '1px solid rgba(244, 63, 94, 0.25)',
              position: 'relative',
              overflow: 'hidden'
            }}>
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '3px',
                background: 'linear-gradient(90deg, #f43f5e, transparent)'
              }} />
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
                  <div style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(244, 63, 94, 0.12)',
                    border: '1px solid rgba(244, 63, 94, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}>
                    <Award size={22} color="#f43f5e" />
                  </div>
                  <span className="badge badge-rose" style={{ fontSize: '0.7rem' }}>
                    STEP 04
                  </span>
                </div>

                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#fff', marginBottom: '0.65rem' }}>
                  STAR Scoring & Feedback
                </h3>
                <p style={{ color: '#94a3b8', fontSize: '0.88rem', lineHeight: 1.6, marginBottom: '1.5rem' }}>
                  Get instant structured feedback on Situation, Task, Action, and Result (1–10). Walk into interviews with polished metrics, crisp stories, and high confidence.
                </p>
              </div>

              {/* Step 4 Micro-Preview */}
              <div style={{
                background: 'rgba(7, 9, 14, 0.75)',
                border: '1px solid rgba(255, 255, 255, 0.06)',
                borderRadius: '10px',
                padding: '0.85rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                  <span style={{ fontSize: '0.72rem', color: '#f43f5e', fontWeight: 700 }}>STAR EVALUATION</span>
                  <span style={{ fontSize: '0.75rem', color: '#34d399', fontWeight: 800, fontFamily: 'JetBrains Mono' }}>92/100</span>
                </div>
                <div style={{ fontSize: '0.72rem', color: '#cbd5e1', lineHeight: 1.4 }}>
                  <strong style={{ color: '#fdba74' }}>Recruiter Tip:</strong> Quantify your database indexing speedup.
                </div>
              </div>
            </div>

          </div>

        </div>
      </section>


      {/* =========================================================
         3. LIVE INTERACTIVE DEMO ("A Little Magic, A Lot of Clarity")
         ========================================================= */}
      <section id="demo-section" style={{
        padding: '5rem 0',
        borderTop: '1px solid rgba(255, 255, 255, 0.06)',
        background: 'linear-gradient(180deg, rgba(7, 9, 14, 0.9) 0%, rgba(10, 14, 26, 0.7) 100%)'
      }}>
        <div className="container">
          
          <div style={{ textAlign: 'center', marginBottom: '3rem' }}>
            <h2 style={{ fontSize: 'clamp(2rem, 3.5vw, 2.75rem)', fontWeight: 800, color: '#fff', marginBottom: '0.75rem', letterSpacing: '-0.02em' }}>
              A Little Magic, A Lot of Clarity.
            </h2>
            <p style={{ color: '#94a3b8', fontSize: '1.05rem', maxWidth: '580px', margin: '0 auto' }}>
              See what happens when you compare your experience against where you want to go next.
            </p>
          </div>

          {demoError && (
            <div style={{
              maxWidth: '850px',
              margin: '0 auto 1.5rem',
              background: 'rgba(244, 63, 94, 0.15)',
              border: '1px solid rgba(244, 63, 94, 0.4)',
              color: '#fca5a5',
              padding: '0.75rem 1.25rem',
              borderRadius: '8px',
              fontSize: '0.9rem'
            }}>
              {demoError}
            </div>
          )}

          {/* Dropzone Card */}
          <div className="glass-card" style={{ maxWidth: '840px', margin: '0 auto', padding: '2.5rem' }}>
            <form onSubmit={handleRunDemoAnalysis}>
              <div style={{ marginBottom: '1.75rem' }}>
                
                {/* Drop Resume */}
                <div style={{
                  border: '2px dashed rgba(255, 255, 255, 0.15)',
                  borderRadius: '12px',
                  padding: '3rem 2rem',
                  textAlign: 'center',
                  background: 'rgba(7, 9, 14, 0.6)',
                  cursor: 'pointer',
                  position: 'relative'
                }}>
                  <input
                    type="file"
                    accept=".pdf"
                    onChange={handleDemoFileChange}
                    style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
                  />
                  <UploadCloud size={40} color="#818cf8" style={{ margin: '0 auto 0.85rem' }} />
                  <div style={{ fontSize: '1.05rem', fontWeight: 600, color: '#f8fafc', marginBottom: '0.35rem' }}>
                    {demoFile ? demoFile.name : 'Drop your resume here (PDF up to 5MB)'}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
                    {demoFile ? 'Ready for analysis' : 'or browse files from your computer'}
                  </div>
                </div>

                {/* Optional Job Description for Alignment Check */}
                <div style={{ marginTop: '1.25rem' }}>
                  <label
                    htmlFor="demo-jd-input"
                    style={{
                      display: 'block',
                      fontSize: '0.85rem',
                      fontWeight: 600,
                      color: '#cbd5e1',
                      marginBottom: '0.5rem'
                    }}
                  >
                    Job Description <span style={{ color: '#64748b', fontWeight: 400 }}>(optional — paste to check alignment with a specific JD)</span>
                  </label>
                  <textarea
                    id="demo-jd-input"
                    className="textarea-field"
                    rows={4}
                    value={demoJd}
                    onChange={(e) => setDemoJd(e.target.value)}
                    placeholder="Paste the target job description here to check your resume alignment..."
                  />
                </div>

              </div>

              {/* Action Button */}
              <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                <button
                  type="submit"
                  disabled={demoLoading}
                  className="btn btn-primary"
                  style={{ padding: '0.85rem 2.25rem', fontSize: '1rem' }}
                >
                  {demoLoading ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      <span>Checking alignment...</span>
                    </>
                  ) : (
                    <span>{demoJd.trim() ? 'Check alignment with JD' : 'Run my free analysis'}</span>
                  )}
                </button>
              </div>
            </form>

            {/* Quick Demo Result Card */}
            {demoResult && (
              <div style={{ marginTop: '2rem', paddingTop: '2rem', borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <div>
                    <span className="badge badge-emerald" style={{ marginBottom: '0.4rem' }}>{demoResult.matchGrade}</span>
                    <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#fff' }}>ATS Semantic Match: {demoResult.atsScore}%</h3>
                  </div>
                  <button onClick={onLaunchAts} className="btn btn-outline" style={{ fontSize: '0.82rem' }}>
                    View Full Gap Breakdown <ArrowRight size={14} />
                  </button>
                </div>
                <p style={{ color: '#cbd5e1', fontSize: '0.9rem', lineHeight: 1.5, marginBottom: '1rem' }}>
                  {demoResult.executiveSummary}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                  {demoResult.skillsAnalysis?.missingTechnicalSkills?.slice(0, 4).map((s, i) => (
                    <span key={i} className="badge badge-rose" style={{ fontSize: '0.7rem' }}>
                      Missing: {s}
                    </span>
                  ))}
                </div>
              </div>
            )}

          </div>

        </div>
      </section>


      {/* =========================================================
         3. THREE CORE FEATURES ("More Than a Resume Checker")
         ========================================================= */}
      <section style={{ padding: '5rem 0', borderTop: '1px solid rgba(255, 255, 255, 0.06)' }}>
        <div className="container">
          
          <div style={{ textAlign: 'center', marginBottom: '3.5rem' }}>
            <div style={{ fontFamily: 'JetBrains Mono', fontSize: '0.78rem', color: '#818cf8', letterSpacing: '0.12em', fontWeight: 600, marginBottom: '0.5rem' }}>
              HOW PREPMATRIX WORKS
            </div>
            <h2 style={{ fontSize: '2.5rem', fontWeight: 800, color: '#fff' }}>
              More Than a Resume Checker.
            </h2>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '2rem' }}>
            
            {/* Card 1: Find Your Edge */}
            <div className="glass-card" style={{ padding: '2rem 1.75rem' }}>
              <div style={{ fontFamily: 'JetBrains Mono', fontSize: '0.75rem', color: '#38bdf8', letterSpacing: '0.1em', fontWeight: 700, marginBottom: '1rem' }}>
                01 / FIND YOUR EDGE
              </div>
              <h3 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#fff', marginBottom: '0.75rem' }}>
                Know what makes you the obvious choice.
              </h3>
              <p style={{ color: '#94a3b8', fontSize: '0.92rem', lineHeight: 1.6, marginBottom: '1.5rem' }}>
                PrepMatrix uncovers the unique strengths in your experience that align with the role — and highlights what's holding you back from clearing the ATS threshold.
              </p>
              <div style={{
                background: 'rgba(7, 9, 14, 0.7)',
                borderRadius: '8px',
                padding: '0.85rem',
                border: '1px solid rgba(255, 255, 255, 0.05)',
                fontSize: '0.8rem',
                color: '#34d399'
              }}>
                ✓ Semantic gap analysis computes missing keywords
              </div>
            </div>

            {/* Card 2: Tell Better Stories */}
            <div className="glass-card" style={{ padding: '2rem 1.75rem' }}>
              <div style={{ fontFamily: 'JetBrains Mono', fontSize: '0.75rem', color: '#a5b4fc', letterSpacing: '0.1em', fontWeight: 700, marginBottom: '1rem' }}>
                02 / TELL BETTER STORIES
              </div>
              <h3 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#fff', marginBottom: '0.75rem' }}>
                Walk into interviews with receipts.
              </h3>
              <p style={{ color: '#94a3b8', fontSize: '0.92rem', lineHeight: 1.6, marginBottom: '1.5rem' }}>
                Our STAR scoring engine evaluates every response across Situation, Task, Action, and Result — coaching you to quantify metrics and highlight engineering tradeoffs.
              </p>
              <div style={{
                background: 'rgba(7, 9, 14, 0.7)',
                borderRadius: '8px',
                padding: '0.85rem',
                border: '1px solid rgba(255, 255, 255, 0.05)',
                fontSize: '0.8rem',
                color: '#a5b4fc'
              }}>
                ✓ Strict structured JSON rubric with ratings out of 10
              </div>
            </div>

            {/* Card 3: Move with Intention */}
            <div className="glass-card" style={{ padding: '2rem 1.75rem' }}>
              <div style={{ fontFamily: 'JetBrains Mono', fontSize: '0.75rem', color: '#f43f5e', letterSpacing: '0.1em', fontWeight: 700, marginBottom: '1rem' }}>
                03 / MOVE WITH INTENTION
              </div>
              <h3 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#fff', marginBottom: '0.75rem' }}>
                A plan you'll actually follow.
              </h3>
              <p style={{ color: '#94a3b8', fontSize: '0.92rem', lineHeight: 1.6, marginBottom: '1.5rem' }}>
                Our adaptive AI dynamically creates realistic follow-up questions tailored to your projects, turning every turn into deliberate interview practice.
              </p>
              <div style={{
                background: 'rgba(7, 9, 14, 0.7)',
                borderRadius: '8px',
                padding: '0.85rem',
                border: '1px solid rgba(255, 255, 255, 0.05)',
                fontSize: '0.8rem',
                color: '#fb7185'
              }}>
                ✓ Adaptive question cycles with hiring verdicts
              </div>
            </div>

          </div>

        </div>
      </section>


      {/* =========================================================
         4. PRACTICE ROOM PREVIEW ("From 'What If?' to 'I've Got This.'")
         ========================================================= */}
      <section style={{
        padding: '5rem 0',
        borderTop: '1px solid rgba(255, 255, 255, 0.06)',
        background: 'radial-gradient(circle at 50% 50%, rgba(99, 102, 241, 0.08) 0%, transparent 60%)'
      }}>
        <div className="container">
          
          <div style={{ textAlign: 'center', marginBottom: '3.5rem' }}>
            <h2 style={{ fontSize: '2.5rem', fontWeight: 800, color: '#fff', marginBottom: '0.75rem' }}>
              From "What If?" to "I've Got This."
            </h2>
            <p style={{ color: '#94a3b8', fontSize: '1.05rem', maxWidth: '620px', margin: '0 auto' }}>
              PrepMatrix turns a job description into a personalized practice room — with questions you'll actually be asked.
            </p>
          </div>

          <div className="glass-card" style={{ maxWidth: '820px', margin: '0 auto', padding: '2.5rem' }}>
            
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: '#4f46e5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Terminal size={16} color="#fff" />
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', color: '#a5b4fc', fontWeight: 700, textTransform: 'uppercase' }}>
                  TECHNICAL PRACTICE DRILL
                </div>
                <div style={{ fontSize: '0.85rem', color: '#64748b' }}>
                  Target Role: Staff AI & Full-Stack Systems Engineer
                </div>
              </div>
            </div>

            <div style={{
              background: 'rgba(7, 9, 14, 0.7)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              borderRadius: '12px',
              padding: '1.5rem',
              marginBottom: '1.5rem',
              fontSize: '1.05rem',
              lineHeight: 1.6,
              color: '#f8fafc'
            }}>
              "In your project, how did you design the signaling architecture to maintain session state when scaling horizontally across multiple instances? Additionally, how do you handle webhook race conditions?"
            </div>

            <div style={{
              background: 'rgba(99, 102, 241, 0.08)',
              borderLeft: '3px solid #6366f1',
              borderRadius: '6px',
              padding: '1rem 1.25rem',
              marginBottom: '2rem'
            }}>
              <div style={{ fontSize: '0.75rem', color: '#a5b4fc', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.25rem' }}>
                YOUR STORY STARTER & AI COACHING CUE
              </div>
              <div style={{ fontSize: '0.85rem', color: '#cbd5e1' }}>
                Structure with STAR: Mention your Redis Pub/Sub adapter, socket auth middleware checks, and quantify p99 latency improvements.
              </div>
            </div>

            <div style={{ textAlign: 'center' }}>
              <button onClick={onLaunchInterview} className="btn btn-primary" style={{ padding: '0.85rem 2.25rem', fontSize: '1rem' }}>
                <span>Launch Interactive Practice Room</span>
                <ArrowRight size={18} />
              </button>
            </div>

          </div>

        </div>
      </section>


      {/* =========================================================
         5. FAQ ACCORDION SECTION
         ========================================================= */}
      <section style={{ padding: '5rem 0', borderTop: '1px solid rgba(255, 255, 255, 0.06)' }}>
        <div className="container" style={{ maxWidth: '800px' }}>
          
          <div style={{ textAlign: 'center', marginBottom: '3rem' }}>
            <h2 style={{ fontSize: '2.2rem', fontWeight: 800, color: '#fff', marginBottom: '0.5rem' }}>
              Frequently Asked Questions
            </h2>
            <p style={{ color: '#94a3b8', fontSize: '0.95rem' }}>
              Everything you need to know about the PrepMatrix AI platform.
            </p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            {FAQS.map((faq, idx) => (
              <div
                key={idx}
                className="glass-card"
                style={{ padding: '1.25rem 1.5rem', cursor: 'pointer' }}
                onClick={() => setOpenFaq(openFaq === idx ? -1 : idx)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h4 style={{ fontSize: '1rem', fontWeight: 700, color: '#fff' }}>
                    {faq.q}
                  </h4>
                  {openFaq === idx ? <ChevronUp size={18} color="#818cf8" /> : <ChevronDown size={18} color="#64748b" />}
                </div>
                {openFaq === idx && (
                  <p style={{ marginTop: '0.85rem', color: '#94a3b8', fontSize: '0.9rem', lineHeight: 1.6, borderTop: '1px solid rgba(255, 255, 255, 0.05)', paddingTop: '0.85rem' }}>
                    {faq.a}
                  </p>
                )}
              </div>
            ))}
          </div>

        </div>
      </section>


      {/* =========================================================
         6. BOTTOM CONVERSION BANNER
         ========================================================= */}
      <section style={{
        padding: '5rem 0 6rem',
        borderTop: '1px solid rgba(255, 255, 255, 0.06)',
        background: 'linear-gradient(180deg, transparent 0%, rgba(79, 70, 229, 0.08) 100%)',
        textAlign: 'center'
      }}>
        <div className="container" style={{ maxWidth: '680px' }}>
          <h2 style={{ fontSize: '2.5rem', fontWeight: 800, color: '#fff', marginBottom: '1rem', letterSpacing: '-0.02em' }}>
            Ready to turn your resume into your next opportunity?
          </h2>
          <p style={{ color: '#94a3b8', fontSize: '1.05rem', lineHeight: 1.6, marginBottom: '2rem' }}>
            Join ambitious candidates who walk into technical interviews with structured stories, quantified metrics, and zero anxiety.
          </p>
          <button onClick={onLaunchInterview} className="btn btn-primary" style={{ padding: '0.9rem 2.5rem', fontSize: '1.05rem' }}>
            <span>Start Free with PrepMatrix</span>
            <ArrowRight size={18} />
          </button>
        </div>
      </section>

    </div>
  );
}
