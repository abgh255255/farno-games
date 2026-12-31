/**
 * API Client for Student Panel & Auth
 */
const FarnoAPI = (() => {
  const TOKEN_KEY = 'farno_token';

  function getToken() {
    return localStorage.getItem(TOKEN_KEY);
  }

  function setToken(token) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    if (options.body && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(path, {
      ...options,
      headers,
      body:
        options.body && !(options.body instanceof FormData)
          ? JSON.stringify(options.body)
          : options.body,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'خطا در ارتباط با سرور');
      err.status = res.status;
      err.errors = data.errors;
      throw err;
    }
    return data;
  }

  return {
    getToken,
    setToken,
    getClasses: () => request('/api/classes'),
    getGames: () => request('/api/games'),
    getInviteInfo: (token) => request(`/api/invite/${encodeURIComponent(token)}`),
    joinByInvite: (payload) => request('/api/invite/join', { method: 'POST', body: payload }),
    registerTeacher: (payload) => request('/api/teachers/register', { method: 'POST', body: payload }),
    login: (payload) => request('/api/login', { method: 'POST', body: payload }),
    me: () => request('/api/me'),
    changePassword: (currentPassword, newPassword) =>
      request('/api/me/password', {
        method: 'PUT',
        body: { current_password: currentPassword, new_password: newPassword },
      }),
    getActivities: () => request('/api/activities'),
    getActivity: (id) => request(`/api/activities/${id}`),
    submitActivity: (id, answers) =>
      request(`/api/activities/${id}/submit`, { method: 'POST', body: { answers } }),
    completeGameActivity: (id, payload) =>
      request(`/api/activities/${id}/game-complete`, { method: 'POST', body: payload }),
    getReport: () => request('/api/report'),
    getLeaderboard: (className, sort = 'score') => {
      const params = new URLSearchParams();
      if (className) params.set('class_name', className);
      if (sort) params.set('sort', sort);
      return request(`/api/ladderboard?${params.toString()}`);
    },
  };
})();
