import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertCircle, Download, ShieldCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { usePwa } from "../context/PwaContext";
import { Footer } from "../components/layout/Footer";

const ERROR_MESSAGES: Record<string, string> = {
  user_blocklist: "Your account has been blocked by an administrator.",
  domain_blocklist: "Your email domain is currently blocked from accessing AirShare.",
  not_whitelisted:
    "Your Google account is not on the AirShare domain or user whitelist.",
  unverified_google_email: "Your Google account email is not verified.",
  invalid_oauth_state: "Login session expired or was invalid. Please try again.",
};

export function LoginPage() {
  const { api, startGoogleLogin } = useAuth();
  const { isInstalled, installApp } = usePwa();
  const [searchParams] = useSearchParams();
  const [rememberMe, setRememberMe] = useState(true);
  const apiConfigured = api.isConfigured();

  const errorCode = searchParams.get("error");
  const errorMessage = errorCode
    ? ERROR_MESSAGES[errorCode] || `Sign-in failed (${errorCode}).`
    : null;

  return (
    <div
      style={{
        minHeight: "100%",
        display: "flex",
        flexDirection: "column",
        background: "var(--as-bg-app)",
      }}
    >
      <main
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
        }}
      >
        <section
          style={{
            width: "100%",
            maxWidth: 420,
            background: "var(--as-bg-surface)",
            border: "1px solid var(--as-border)",
            borderRadius: "var(--as-radius-lg)",
            boxShadow: "var(--as-shadow-md)",
            padding: 32,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24 }}>
            <img
              src={`${import.meta.env.BASE_URL}logo.jpg`}
              alt="AirShare"
              style={{
                width: 44,
                height: 44,
                borderRadius: 10,
                objectFit: "cover",
                border: "1px solid var(--as-border)",
              }}
            />
            <div>
              <h1
                style={{
                  margin: 0,
                  fontSize: 22,
                  fontWeight: 500,
                  letterSpacing: "-0.01em",
                  color: "var(--as-text-primary)",
                }}
              >
                AirShare
              </h1>
              <p style={{ margin: 0, fontSize: 13, color: "var(--as-text-secondary)" }}>
                Shared Google Drive workspace
              </p>
            </div>
          </div>

          {errorMessage && (
            <div
              role="alert"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
                padding: 12,
                marginBottom: 20,
                borderRadius: "var(--as-radius-md)",
                background: "var(--as-danger-soft)",
                color: "var(--as-danger)",
                fontSize: 13,
              }}
            >
              <AlertCircle size={18} strokeWidth={1.6} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{errorMessage}</span>
            </div>
          )}

          {!apiConfigured && (
            <div
              role="alert"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
                padding: 12,
                marginBottom: 20,
                borderRadius: "var(--as-radius-md)",
                background: "var(--as-danger-soft)",
                color: "var(--as-danger)",
                fontSize: 13,
              }}
            >
              <AlertCircle size={18} strokeWidth={1.6} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Backend Worker URL is not configured yet. Set repository variable{" "}
                <code>VITE_API_BASE_URL</code> or localStorage key <code>airshare_api_base</code>.
              </span>
            </div>
          )}

          <p
            style={{
              margin: "0 0 20px",
              fontSize: 14,
              color: "var(--as-text-secondary)",
              lineHeight: 1.5,
            }}
          >
            Sign in with an authorized institutional or allowlisted Google account to browse, upload, and share files inside AirShare.
          </p>

          <button
            type="button"
            disabled={!apiConfigured}
            onClick={() => startGoogleLogin(rememberMe)}
            className="btn btn-primary"
            style={{ width: "100%", height: 44, fontSize: 14 }}
          >
            Continue with Google
          </button>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              marginTop: 16,
              fontSize: 13,
              color: "var(--as-text-secondary)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              style={{ accentColor: "var(--as-primary)", width: 16, height: 16 }}
            />
            <span>Keep me signed in for 90 days</span>
          </label>

          {!isInstalled && (
            <button
              type="button"
              onClick={() => void installApp()}
              className="btn btn-secondary"
              style={{ width: "100%", height: 38, marginTop: 12, fontSize: 13 }}
            >
              <Download size={15} strokeWidth={1.5} />
              <span>Install App</span>
            </button>
          )}

          <div
            style={{
              marginTop: 20,
              paddingTop: 16,
              borderTop: "1px solid var(--as-border)",
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              color: "var(--as-text-muted)",
            }}
          >
            <ShieldCheck size={16} strokeWidth={1.5} style={{ flexShrink: 0 }} />
            <span>Protected by Google OAuth 2.0 PKCE and domain/user policy rules</span>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
