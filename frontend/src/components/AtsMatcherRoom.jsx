import React, { useState } from 'react';
import { Sparkles, UploadCloud, CheckCircle2, XCircle, AlertCircle, Loader2 } from 'lucide-react';
import { resumeApi } from '../services/api';

export default function AtsMatcherRoom({ user, onRequireAuth, onResumeUploaded }) {
  const [file, setFile] = useState(null);
  const [jobDescription, setJobDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [analysisResult, setAnalysisResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      const selected = e.target.files[0];
      if (selected.type !== 'application/pdf') {
        setErrorMsg('Please select a valid PDF file.');
        return;
      }
      setFile(selected);
      setErrorMsg('');
    }
  };

  const handleRunAnalysis = async (e) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!file) {
      setErrorMsg('Please select a PDF resume file.');
      return;
    }
    if (!jobDescription.trim()) {
      setErrorMsg('Please paste the target Job Description.');
      return;
    }

    setErrorMsg('');
    setLoading(true);

    try {
      // 1. Upload Resume & Parse
      const uploadRes = await resumeApi.uploadResume(file, jobDescription);
      if (uploadRes.data?.success) {
        const resumeId = uploadRes.data.resume.id;
        onResumeUploaded();

        // 2. Run ATS Scoring against JD
        const scoreRes = await resumeApi.analyzeAtsScore(resumeId, jobDescription);
        if (scoreRes.data?.success) {
          setAnalysisResult(scoreRes.data.analysis);
        }
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to process ATS resume match. Ensure your PDF has selectable text.');
    } finally {
      setLoading(false);
    }
  };

  const getScoreColor = (score) => {
    if (score >= 75) return '#10b981';
    if (score >= 50) return '#f59e0b';
    return '#f43f5e';
  };

  return (
    <div style={{ padding: '2rem 0 5rem' }}>
      <div className="container">

        {/* Title */}
        <div style={{ textAlign: 'center', marginBottom: '2.5rem' }}>
          <div className="badge badge-orange" style={{ marginBottom: '0.85rem' }}>
            <span>🔍</span> CORPORATE ATS SCANNER • KEYWORD GAP ALIGNMENT
          </div>
          <h1 style={{ fontSize: 'clamp(2rem, 4vw, 3rem)', fontWeight: 800, letterSpacing: '-0.02em', marginBottom: '0.6rem' }}>
            ATS Resume & Job Description Matcher
          </h1>
          <p style={{ color: '#94a3b8', maxWidth: '640px', margin: '0 auto', fontSize: '1rem', lineHeight: 1.6 }}>
            Corporate Applicant Tracking Systems (Workday, Greenhouse) filter out 75% of resumes before a human recruiter sees them. Calculate your exact semantic match score and missing keywords.
          </p>
        </div>

        {errorMsg && (
          <div style={{
            maxWidth: '850px',
            margin: '0 auto 1.5rem',
            background: 'rgba(244, 63, 94, 0.15)',
            border: '1px solid rgba(244, 63, 94, 0.4)',
            color: '#fca5a5',
            padding: '0.85rem 1.25rem',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.9rem'
          }}>
            <AlertCircle size={18} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* INPUT GRID */}
        <div className="glass-card" style={{ maxWidth: '960px', margin: '0 auto 2.5rem' }}>
          <form onSubmit={handleRunAnalysis}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.75rem', marginBottom: '1.75rem' }}>
              
              {/* Left: Resume Upload */}
              <div>
                <label style={{ fontSize: '0.9rem', color: '#cbd5e1', fontWeight: 700, display: 'block', marginBottom: '0.5rem' }}>
                  1. Candidate Resume (PDF)
                </label>
                <div style={{
                  border: '2px dashed rgba(56, 189, 248, 0.3)',
                  borderRadius: '12px',
                  padding: '2.5rem 1.5rem',
                  textAlign: 'center',
                  background: 'rgba(10, 16, 31, 0.6)',
                  cursor: 'pointer',
                  transition: 'border-color 0.2s ease',
                  position: 'relative'
                }}>
                  <input
                    type="file"
                    accept=".pdf"
                    onChange={handleFileChange}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: '100%',
                      opacity: 0,
                      cursor: 'pointer'
                    }}
                  />
                  <UploadCloud size={40} color="#38bdf8" style={{ margin: '0 auto 0.75rem' }} />
                  <div style={{ fontSize: '0.95rem', fontWeight: 600, color: '#f8fafc', marginBottom: '0.35rem' }}>
                    {file ? file.name : 'Click or Drag & Drop PDF Resume'}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                    {file ? `${(file.size / 1024).toFixed(1)} KB (Ready to analyze)` : 'PDF format up to 5MB'}
                  </div>
                </div>
              </div>

              {/* Right: Job Description */}
              <div>
                <label style={{ fontSize: '0.9rem', color: '#cbd5e1', fontWeight: 700, display: 'block', marginBottom: '0.5rem' }}>
                  2. Target Job Description (JD)
                </label>
                <textarea
                  required
                  rows={7}
                  value={jobDescription}
                  onChange={(e) => setJobDescription(e.target.value)}
                  placeholder="Paste the full job posting here (e.g. 'We are hiring a Full Stack Engineer with proficiency in Node.js, Express, React, Redis, WebSockets, Kafka, and Docker...')"
                  className="textarea-field"
                  style={{ height: 'calc(100% - 2.2rem)' }}
                />
              </div>

            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn btn-orange"
              style={{ width: '100%', padding: '0.9rem', fontSize: '1.05rem' }}
            >
              {loading ? (
                <>
                  <Loader2 size={20} className="animate-spin" />
                  <span>Parsing In-Memory PDF & Analyzing ATS Alignment via Gemini...</span>
                </>
              ) : (
                <>
                  <Sparkles size={18} />
                  <span>Execute Semantic ATS Gap Analysis</span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* RESULTS REPORT */}
        {analysisResult && (
          <div className="glass-card" style={{ maxWidth: '960px', margin: '0 auto' }}>
            
            {/* Top Score Bar */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingBottom: '1.75rem',
              borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
              marginBottom: '2rem'
            }}>
              <div>
                <div style={{ fontSize: '0.8rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', marginBottom: '0.35rem' }}>
                  Applicant Tracking System Result
                </div>
                <h3 style={{ fontSize: '1.75rem', fontWeight: 800, color: '#fff', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  Match Grade: 
                  <span style={{ color: getScoreColor(analysisResult.atsScore) }}>
                    {analysisResult.matchGrade}
                  </span>
                </h3>
                <p style={{ color: '#cbd5e1', fontSize: '0.92rem', maxWidth: '600px', marginTop: '0.5rem', lineHeight: 1.5 }}>
                  {analysisResult.executiveSummary}
                </p>
              </div>

              {/* Score Circular Badge */}
              <div style={{
                width: '110px',
                height: '110px',
                borderRadius: '50%',
                border: `4px solid ${getScoreColor(analysisResult.atsScore)}`,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(10, 16, 31, 0.8)',
                boxShadow: `0 0 30px ${getScoreColor(analysisResult.atsScore)}40`
              }}>
                <span style={{ fontSize: '2.2rem', fontWeight: 900, fontFamily: 'JetBrains Mono', color: '#fff' }}>
                  {analysisResult.atsScore}
                </span>
                <span style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase' }}>
                  ATS Score
                </span>
              </div>
            </div>

            {/* Two-Column Skills Analysis */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.75rem', marginBottom: '2rem' }}>
              
              {/* Matched Skills */}
              <div style={{ background: 'rgba(15, 23, 42, 0.6)', padding: '1.25rem', borderRadius: '12px', border: '1px solid rgba(16, 185, 129, 0.2)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', color: '#34d399', fontWeight: 700, fontSize: '0.9rem' }}>
                  <CheckCircle2 size={18} />
                  <span>
                    MATCHED TECHNICAL SKILLS ({
                      (analysisResult.skillsAnalysis?.matchedTechnicalSkills?.length || 0) +
                      (analysisResult.skillsAnalysis?.matchedToolsAndFrameworks?.length || 0)
                    })
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                  {analysisResult.skillsAnalysis?.matchedTechnicalSkills?.map((skill, i) => (
                    <span key={i} className="badge badge-emerald">
                      {skill}
                    </span>
                  ))}
                  {analysisResult.skillsAnalysis?.matchedToolsAndFrameworks?.map((tool, i) => (
                    <span key={i} className="badge badge-emerald">
                      {tool}
                    </span>
                  ))}
                </div>
              </div>

              {/* Missing Skills */}
              <div style={{ background: 'rgba(15, 23, 42, 0.6)', padding: '1.25rem', borderRadius: '12px', border: '1px solid rgba(244, 63, 94, 0.2)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', color: '#fb7185', fontWeight: 700, fontSize: '0.9rem' }}>
                  <XCircle size={18} />
                  <span>
                    MISSING HIGH-PRIORITY KEYWORDS ({
                      (analysisResult.skillsAnalysis?.missingTechnicalSkills?.length || 0) +
                      (analysisResult.skillsAnalysis?.missingToolsAndFrameworks?.length || 0)
                    })
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                  {analysisResult.skillsAnalysis?.missingTechnicalSkills?.map((skill, i) => (
                    <span key={i} className="badge badge-rose">
                      {skill}
                    </span>
                  ))}
                  {analysisResult.skillsAnalysis?.missingToolsAndFrameworks?.map((tool, i) => (
                    <span key={i} className="badge badge-rose">
                      {tool}
                    </span>
                  ))}
                </div>
              </div>

            </div>

            {/* Actionable Recommendations */}
            <div style={{
              background: 'rgba(15, 23, 42, 0.7)',
              border: '1px solid rgba(56, 189, 248, 0.2)',
              borderRadius: '12px',
              padding: '1.5rem'
            }}>
              <h4 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#38bdf8', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Sparkles size={18} /> Actionable Steps to Boost Your ATS Pass-Rate
              </h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {analysisResult.actionableRecommendations?.map((rec, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', fontSize: '0.9rem', color: '#cbd5e1', lineHeight: 1.5 }}>
                    <div style={{
                      width: '20px',
                      height: '20px',
                      borderRadius: '50%',
                      background: 'rgba(56, 189, 248, 0.15)',
                      color: '#38bdf8',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      flexShrink: 0,
                      marginTop: '2px'
                    }}>
                      {i + 1}
                    </div>
                    <span>{rec}</span>
                  </div>
                ))}
              </div>
            </div>

          </div>
        )}

      </div>
    </div>
  );
}
