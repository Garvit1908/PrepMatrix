import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true, // Enables httpOnly cookie passing
  headers: {
    'Content-Type': 'application/json'
  }
});

// Attach bearer token fallback if saved in localStorage
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('prepmatrix_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Interceptor for 401 handling
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Session expired or unauthenticated
      localStorage.removeItem('prepmatrix_token');
    }
    return Promise.reject(error);
  }
);

/* =========================================================
   AUTH API
   ========================================================= */
export const authApi = {
  signup: (data) => api.post('/auth/signup', data),
  verifyOtp: (data) => api.post('/auth/verify-otp', data),
  resendOtp: (data) => api.post('/auth/resend-otp', data),
  login: (data) => api.post('/auth/login', data),
  googleLogin: (idToken) => api.post('/auth/google', { idToken }),
  getMe: () => api.get('/auth/me'),
  updateProfile: (data) => api.put('/auth/profile', data),
  changePassword: (data) => api.put('/auth/change-password', data),
  logout: () => api.post('/auth/logout')
};

/* =========================================================
   RESUME & ATS API
   ========================================================= */
export const resumeApi = {
  uploadResume: (file, jobDescription = '') => {
    const formData = new FormData();
    formData.append('resume', file);
    if (jobDescription) {
      formData.append('jobDescription', jobDescription);
    }
    return api.post('/resume/upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    });
  },
  getMyResumes: () => api.get('/resume/my-resumes'),
  getResumeById: (id) => api.get(`/resume/${id}`),
  analyzeAtsScore: (id, jobDescription) => api.post(`/resume/${id}/ats-score`, { jobDescription }),
  deleteResume: (id) => api.delete(`/resume/${id}`)
};

/* =========================================================
   INTERVIEW & EVALUATION API
   ========================================================= */
export const interviewApi = {
  startInterview: (data) => api.post('/interview/start', data),
  submitAnswer: (data) => api.post('/interview/submit-answer', data),
  getMyInterviews: () => api.get('/interview/my-interviews'),
  getInterviewSession: (id) => api.get(`/interview/${id}`),
  deleteInterview: (id) => api.delete(`/interview/${id}`)
};

export default api;
