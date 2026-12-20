import axios from 'axios';

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1').replace(/\/+$/, '');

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

// Automatic silent refresh on 401 using the backend's rotating refresh-token cookie
let refreshPromise = null;
const AUTH_SKIP_REFRESH_PATHS = ['/auth/login', '/auth/signup', '/auth/verify-otp', '/auth/resend-otp', '/auth/google', '/auth/refresh-token'];

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const url = originalRequest?.url || '';

    const shouldSkip = AUTH_SKIP_REFRESH_PATHS.some((path) => url.includes(path));

    if (status === 401 && originalRequest && !originalRequest._retry && !shouldSkip) {
      originalRequest._retry = true;
      try {
        if (!refreshPromise) {
          refreshPromise = api.post('/auth/refresh-token').finally(() => {
            refreshPromise = null;
          });
        }
        await refreshPromise;
        // Clear any stale localStorage bearer token so the fresh httpOnly cookie is used
        localStorage.removeItem('prepmatrix_token');
        if (originalRequest.headers) {
          delete originalRequest.headers.Authorization;
        }
        return api(originalRequest);
      } catch (refreshError) {
        localStorage.removeItem('prepmatrix_token');
        return Promise.reject(refreshError);
      }
    }

    if (status === 401) {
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
   GITHUB REPOSITORY RAG API
   ========================================================= */
export const repositoryApi = {
  connect: (data) => api.post('/repositories', data),
  list: () => api.get('/repositories'),
  getById: (id) => api.get(`/repositories/${id}`),
  getStatus: (id) => api.get(`/repositories/${id}/status`),
  reindex: (id, force = false) => api.post(`/repositories/${id}/reindex`, { force }),
  delete: (id) => api.delete(`/repositories/${id}`)
};

/* =========================================================
   INTERVIEW & EVALUATION API
   ========================================================= */
export const interviewApi = {
  startInterview: (data) => api.post('/interview/start', data),
  submitAnswer: (data) => api.post('/interview/submit-answer', data),
  retryEvaluation: (id, turnNumber) => api.post(`/interview/${id}/retry-evaluation`, { turnNumber }),
  getMyInterviews: () => api.get('/interview/my-interviews'),
  getInterviewSession: (id) => api.get(`/interview/${id}`),
  deleteInterview: (id) => api.delete(`/interview/${id}`)
};

export default api;
