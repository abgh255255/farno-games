/**
 * API Client for Admin Panel
 */
const AdminAPI = (() => {
  const TOKEN_KEY = 'farno_token';

  function getToken() {
    return localStorage.getItem(TOKEN_KEY);
  }

  function clearToken() {
    localStorage.removeItem(TOKEN_KEY);
  }

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const isFormData = options.body instanceof FormData;
    if (options.body && !isFormData) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(path, {
      ...options,
      headers,
      body: options.body && !isFormData ? JSON.stringify(options.body) : options.body,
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
    clearToken,
    me: () => request('/api/me'),
    getGames: () => request('/api/games'),
    getClasses: () => request('/api/classes'),
    getAdminClasses: () => request('/api/admin/classes'),
    getClassStudents: (id) => request(`/api/admin/classes/${id}/students`),
    addClass: (name) => request('/api/admin/classes', { method: 'POST', body: { name } }),
    updateClass: (id, name) =>
      request(`/api/admin/classes/${id}`, { method: 'PUT', body: { name } }),
    updateClassInvite: (id, payload) =>
      request(`/api/admin/classes/${id}/invite`, { method: 'PUT', body: payload }),
    regenerateClassInvite: (id) =>
      request(`/api/admin/classes/${id}/invite/regenerate`, { method: 'POST' }),
    deleteClass: (id) => request(`/api/admin/classes/${id}`, { method: 'DELETE' }),
    updateStudentClass: (userId, className) =>
      request(`/api/admin/users/${userId}/class`, {
        method: 'PUT',
        body: { class_name: className },
      }),
    resetStudentPassword: (userId, password) =>
      request(`/api/admin/users/${userId}/password`, {
        method: 'PUT',
        body: { password },
      }),
    getTeachers: () => request('/api/admin/teachers'),
    createTeacher: (payload) =>
      request('/api/admin/teachers', { method: 'POST', body: payload }),
    resetTeacherPassword: (teacherId, password) =>
      request(`/api/admin/teachers/${teacherId}/password`, {
        method: 'PUT',
        body: { password },
      }),
    deleteTeacher: (teacherId) =>
      request(`/api/admin/teachers/${teacherId}`, { method: 'DELETE' }),
    getStats: () => request('/api/admin/stats'),
    getUsers: (className) => {
      const qs = className ? `?class_name=${encodeURIComponent(className)}` : '';
      return request(`/api/admin/users${qs}`);
    },
    downloadStudentsTemplate: async () => {
      const token = getToken();
      const res = await fetch('/api/admin/students/template', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'خطا در دانلود فایل نمونه اکسل');
      }
      return res.blob();
    },
    importStudentsExcel: (file, { dryRun = false, passwordMode = 'student_code', customPassword = '', updateExisting = true } = {}) => {
      const form = new FormData();
      form.append('file', file);
      form.append('password_mode', passwordMode);
      form.append('custom_password', customPassword);
      form.append('update_existing', String(Boolean(updateExisting)));
      return request(`/api/admin/students/import${dryRun ? '?dryRun=true' : ''}`, {
        method: 'POST',
        body: form,
      });
    },
    getActivities: () => request('/api/admin/activities'),
    getActivity: (id) => request(`/api/admin/activities/${id}`),
    testGradeActivity: (id, answers) =>
      request(`/api/admin/activities/${id}/test-grade`, {
        method: 'POST',
        body: { answers },
      }),
    createActivity: (payload) =>
      request('/api/admin/activities', { method: 'POST', body: payload }),
    importActivities: (payload, dryRun = false) =>
      request(`/api/admin/activities/import${dryRun ? '?dryRun=true' : ''}`, {
        method: 'POST',
        body: payload,
      }),
    updateActivity: (id, payload) =>
      request(`/api/admin/activities/${id}`, { method: 'PUT', body: payload }),
    deleteActivity: (id) => request(`/api/admin/activities/${id}`, { method: 'DELETE' }),
    uploadAudio: (file) => {
      const form = new FormData();
      form.append('audio', file);
      return request('/api/admin/upload-audio', { method: 'POST', body: form });
    },
    getAttempts: (activityId) => request(`/api/admin/attempts/${activityId}`),
    getPublicAttempts: (activityId) => request(`/api/admin/activities/${activityId}/public-attempts`),
    deletePublicAttempt: (attemptId) =>
      request(`/api/admin/public-attempts/${attemptId}`, { method: 'DELETE' }),
    regenerateShareCode: (activityId) =>
      request(`/api/admin/activities/${activityId}/regenerate-share-code`, { method: 'POST' }),
    downloadPublicAttemptsExcel: async (activityId) => {
      const token = getToken();
      const res = await fetch(`/api/admin/activities/${activityId}/public-attempts/export`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'خطا در دانلود فایل امتیازات');
      }
      const contentType = res.headers.get('content-type') || '';
      const ext = contentType.includes('csv') ? 'csv' : 'xlsx';
      return { blob: await res.blob(), ext };
    },
    getLeaderboard: (className, sort = 'score') => {
      const params = new URLSearchParams();
      if (className) params.set('class_name', className);
      if (sort) params.set('sort', sort);
      return request(`/api/ladderboard?${params.toString()}`);
    },
  };
})();
