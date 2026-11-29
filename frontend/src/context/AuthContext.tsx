import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiClient, type AuthTokenBundle } from "../api/client";
import type { AuthUser } from "../types/api";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isAdminVerified: boolean;
  adminRole: "admin" | "super_admin" | null;
  api: ApiClient;
  startGoogleLogin: (rememberMe: boolean) => void;
  completeOAuthCallback: (code: string) => Promise<void>;
  verifyAdminCredentials: (email: string, password: string) => Promise<void>;
  clearAdminSession: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const SESSION_STORE_KEY = "airshare_session_fallback";

function loadFallbackTokens(): AuthTokenBundle {
  try {
    const raw = window.localStorage.getItem(SESSION_STORE_KEY);
    if (!raw) return { accessToken: null, refreshToken: null, csrfToken: null };
    return JSON.parse(raw) as AuthTokenBundle;
  } catch {
    return { accessToken: null, refreshToken: null, csrfToken: null };
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const tokensRef = useRef<AuthTokenBundle>(loadFallbackTokens());
  const adminTokenRef = useRef<string | null>(null);

  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [adminRole, setAdminRole] = useState<"admin" | "super_admin" | null>(null);

  const persistTokens = useCallback(
    (next: Partial<AuthTokenBundle> & { user?: AuthUser }) => {
      tokensRef.current = {
        accessToken: next.accessToken ?? tokensRef.current.accessToken,
        refreshToken: next.refreshToken ?? tokensRef.current.refreshToken,
        csrfToken: next.csrfToken ?? tokensRef.current.csrfToken,
      };
      if (next.user) setUser(next.user);
      try {
        window.localStorage.setItem(
          SESSION_STORE_KEY,
          JSON.stringify({
            accessToken: tokensRef.current.accessToken,
            refreshToken: tokensRef.current.refreshToken,
            csrfToken: tokensRef.current.csrfToken,
          })
        );
      } catch {
        // ignore
      }
    },
    []
  );

  const clearAuth = useCallback(() => {
    tokensRef.current = { accessToken: null, refreshToken: null, csrfToken: null };
    adminTokenRef.current = null;
    setUser(null);
    setAdminRole(null);
    try {
      window.localStorage.removeItem(SESSION_STORE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const api = useMemo(
    () =>
      new ApiClient({
        getAuth: () => tokensRef.current,
        setAuth: persistTokens,
        clearAuth,
        getAdminToken: () => adminTokenRef.current,
      }),
    [clearAuth, persistTokens]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (tokensRef.current.accessToken) {
          const me = await api.getMe();
          if (active) setUser(me);
        } else {
          await api.refreshSession();
        }
      } catch {
        if (active) clearAuth();
      } finally {
        if (active) setLoading(false);
      }
    })();

    // Silent background JWT refresh every 12 minutes while active
    const intervalId = window.setInterval(() => {
      if (tokensRef.current.refreshToken || tokensRef.current.accessToken) {
        void api.refreshSession();
      }
    }, 12 * 60 * 1000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [api, clearAuth]);

  const startGoogleLogin = useCallback(
    (rememberMe: boolean) => {
      window.location.href = api.buildGoogleLoginUrl(rememberMe);
    },
    [api]
  );

  const completeOAuthCallback = useCallback(
    async (code: string) => {
      const data = await api.exchangeAuthCode(code);
      persistTokens({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        csrfToken: data.csrfToken,
        user: data.user,
      });
    },
    [api, persistTokens]
  );

  const verifyAdminCredentials = useCallback(
    async (email: string, password: string) => {
      const res = await api.adminLogin(email, password);
      adminTokenRef.current = res.adminToken;
      setAdminRole(res.role === "super_admin" ? "super_admin" : "admin");
    },
    [api]
  );

  const clearAdminSession = useCallback(() => {
    adminTokenRef.current = null;
    setAdminRole(null);
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
  }, [api]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAdminVerified: Boolean(adminRole && adminTokenRef.current),
        adminRole,
        api,
        startGoogleLogin,
        completeOAuthCallback,
        verifyAdminCredentials,
        clearAdminSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
