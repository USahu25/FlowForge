import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  headers: {
    "Content-Type": "application/json"
  }
});

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem("flowforge-token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && error.config?.headers?.Authorization) {
      sessionStorage.removeItem("flowforge-token");
      window.dispatchEvent(new Event("flowforge:unauthorized"));
    }
    return Promise.reject(error);
  }
);

export function getApiError(error) {
  if (axios.isAxiosError(error)) {
    return error.response?.data?.message || "The request could not be completed.";
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

export default api;
