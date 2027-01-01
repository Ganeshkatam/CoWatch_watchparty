import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useHistory, useLocation, Link } from "react-router-dom";
import {
  PasswordInput,
  Button,
  Paper,
  Title,
  Text,
  Alert,
  TextInput,
  Avatar,
  Tooltip,
  Divider,
  Checkbox,
} from "@mantine/core";
import { IconPhoto, IconX, IconBrandGoogleFilled } from "@tabler/icons-react";
import { supabase } from "../../utils/supabaseClient";
import { authClient, isCustomAuthEnabled } from "../../utils/authClient";
import { updateUserProfile } from "../../api/profile";
import config from "../../config";
import styles from "./AuthShell.module.css";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";
import {
  ALLOWED_SOURCE_IMAGE_ACCEPT,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_STORAGE_IMAGE_BYTES,
  autoCreateUsername,
  convertImageToWebP,
  isAllowedSourceImageType,
  openFileSelector,
  serverPath,
  uploadAvatarViaServer,
} from "../../utils/utils";
import { getSafeRedirectUrl } from "../../utils/redirect";
import { calculateAge } from "../../utils/age";
import { PremiumDatePicker } from "./PremiumDatePicker";

export const SIGNUP_AVATAR_PRESETS = [
  { id: "avatar-1", label: "Cosmic", url: "/avatars/avatar_2.webp" },
  { id: "avatar-2", label: "Neon Pop", url: "/avatars/avatar_1.webp" },
  { id: "avatar-3", label: "Cyberpunk", url: "/avatars/avatar_3.webp" },
  { id: "avatar-4", label: "Anime Chill", url: "/avatars/avatar_4.webp" },
  { id: "avatar-5", label: "Retro Synth", url: "/avatars/avatar_5.webp" },
];

const ALLOWED_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "zoho.com",
  "proton.me",
  "protonmail.com",
]);

const EMAIL_PROVIDER_ERROR = "Email provider is not supported.";

const isAllowedEmailDomain = (value: string) => {
  const email = value.trim().toLowerCase();
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@") || at === email.length - 1 || /\s/.test(email)) {
    return false;
  }
  return ALLOWED_EMAIL_DOMAINS.has(email.slice(at + 1));
};

const AGE_ELIGIBILITY_WINDOW_MS = 10 * 60 * 1000; // 10 minutes window

const getSessionAgeEligibility = (): boolean => {
  try {
    const rawExpiry = window.sessionStorage?.getItem("cowatch_signup_age_eligible_expires_at");
    if (!rawExpiry) return false;
    const expiresAt = parseInt(rawExpiry, 10);
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
      window.sessionStorage?.removeItem("cowatch_signup_age_eligible_expires_at");
      window.sessionStorage?.removeItem("cowatch_signup_terms_agreed");
      return false;
    }
    return true;
  } catch {
    return false;
  }
};

export const Signup = () => {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [dob, setDob] = useState("");
  const [dobError, setDobError] = useState<string | null>(null);
  const [agreedToTerms, setAgreedToTerms] = useState<boolean>(() => {
    try {
      return window.sessionStorage?.getItem("cowatch_signup_terms_agreed") === "true";
    } catch {
      return false;
    }
  });
  const [termsError, setTermsError] = useState<string | null>(null);
  const [isAgeEligible, setIsAgeEligible] = useState<boolean>(getSessionAgeEligibility);
  const [googleLoading, setGoogleLoading] = useState(false);

  // Profile photo selection state
  const [selectedAvatarUrl, setSelectedAvatarUrl] = useState<string | null>(SIGNUP_AVATAR_PRESETS[0].url);
  const [customAvatarFile, setCustomAvatarFile] = useState<File | null>(null);
  const [customAvatarPreview, setCustomAvatarPreview] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isDuplicate, setIsDuplicate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [usernameSuffix] = useState(() => Math.floor(1000 + Math.random() * 9000));
  const autoUsername = useMemo(
    () => autoCreateUsername(name, email, usernameSuffix),
    [name, email, usernameSuffix]
  );

  const activeAvatarPreview = customAvatarPreview || selectedAvatarUrl || "/avatars/avatar_1.webp";

  useEffect(() => {
    return () => {
      if (customAvatarPreview) {
        URL.revokeObjectURL(customAvatarPreview);
      }
    };
  }, [customAvatarPreview]);

  const handleSelectPreset = (url: string) => {
    setSelectedAvatarUrl(url);
    setCustomAvatarFile(null);
    if (customAvatarPreview) {
      URL.revokeObjectURL(customAvatarPreview);
      setCustomAvatarPreview(null);
    }
    setAvatarError(null);
  };

  const handleUploadCustomPhoto = async () => {
    try {
      const files = await openFileSelector(ALLOWED_SOURCE_IMAGE_ACCEPT);
      if (!files || files.length === 0) return;
      const file = files[0];
      if (!isAllowedSourceImageType(file.type, file.name)) {
        setAvatarError("Only JPG, PNG, WebP, BMP, and TIFF images are allowed.");
        return;
      }
      if (file.size > MAX_SOURCE_IMAGE_BYTES) {
        setAvatarError("Image must be 10MB or smaller before conversion.");
        return;
      }
      const webpBlob = await convertImageToWebP(file, {
        contentType: file.type,
        fileName: file.name,
        maxDimension: 1024,
        maxBytes: MAX_STORAGE_IMAGE_BYTES,
      });
      const baseName = file.name.replace(/\.[^/.]+$/, "") || "avatar";
      const webpFile = new File([webpBlob], `${baseName}.webp`, { type: "image/webp" });
      setAvatarError(null);
      setCustomAvatarFile(webpFile);
      const preview = URL.createObjectURL(webpFile);
      setCustomAvatarPreview(preview);
      setSelectedAvatarUrl(null);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "Failed to process image.");
    }
  };

  const handleClearAvatar = () => {
    setSelectedAvatarUrl(null);
    setCustomAvatarFile(null);
    if (customAvatarPreview) {
      URL.revokeObjectURL(customAvatarPreview);
      setCustomAvatarPreview(null);
    }
    setAvatarError(null);
  };

  useDocumentMetadata({
    title: "Sign Up",
    description: "Create a free CoWatch account to host watch parties and connect with friends.",
  });
  const history = useHistory();
  const location = useLocation();

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const handleVerifyAge = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDobError(null);
    setTermsError(null);

    if (!dob) {
      const msg = "Please enter your date of birth";
      setDobError(msg);
      return;
    }

    if (!agreedToTerms) {
      setTermsError("Please agree to the Terms of Service and Privacy Policy to continue.");
      return;
    }

    const ageCheck = calculateAge(dob);
    if (!ageCheck.valid || !ageCheck.isEligible) {
      const msg = ageCheck.error || "You must be at least 18 years of age to create an account.";
      setDobError(msg);
      setIsAgeEligible(false);
      try {
        window.sessionStorage?.removeItem("cowatch_signup_age_eligible_expires_at");
        window.sessionStorage?.removeItem("cowatch_signup_terms_agreed");
      } catch {}
      return;
    }

    setIsAgeEligible(true);
    try {
      const expiresAt = (Date.now() + AGE_ELIGIBILITY_WINDOW_MS).toString();
      window.sessionStorage?.setItem("cowatch_signup_age_eligible_expires_at", expiresAt);
      window.sessionStorage?.setItem("cowatch_signup_terms_agreed", "true");
    } catch {}
  };

  const handleResetAgeGate = useCallback(() => {
    setIsAgeEligible(false);
    setDobError(null);
    setError(null);
    try {
      window.sessionStorage?.removeItem("cowatch_signup_age_eligible_expires_at");
      window.sessionStorage?.removeItem("cowatch_signup_terms_agreed");
    } catch {}
  }, []);

  useEffect(() => {
    if (!isAgeEligible) return;
    try {
      const rawExpiry = window.sessionStorage?.getItem("cowatch_signup_age_eligible_expires_at");
      if (!rawExpiry) return;
      const expiresAt = parseInt(rawExpiry, 10);
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        handleResetAgeGate();
        return;
      }
      const timer = setTimeout(() => {
        handleResetAgeGate();
      }, remaining);
      return () => clearTimeout(timer);
    } catch {}
  }, [isAgeEligible, handleResetAgeGate]);

  const handleGoogleSignUp = async () => {
    if (!isAgeEligible) {
      setError("Please confirm your 18+ eligibility before continuing.");
      return;
    }
    setError(null);
    setGoogleLoading(true);
    try {
      try {
        window.sessionStorage?.setItem("cowatch_pending_oauth", "google");
      } catch (e) { }
      const params = new URLSearchParams(location.search);
      const redirectTarget = getSafeRedirectUrl(params.get("redirect") || params.get("next"), "/");
      const redirectTo = `${window.location.origin}${redirectTarget}`;

      if (isCustomAuthEnabled()) {
        window.location.assign(authClient.getGoogleSignInUrl());
        return;
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
        },
      });
      if (error) throw error;
    } catch (err: any) {
      console.error("Google Auth error:", err);
      try {
        window.sessionStorage?.removeItem("cowatch_pending_oauth");
      } catch (e) { }
      setError(err.message);
      setGoogleLoading(false);
    }

  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setNameError(null);
    setPasswordError(null);
    setDobError(null);
    setSuccess(null);
    setIsDuplicate(false);

    if (!name.trim()) {
      setNameError("Please enter your name");
      return;
    }

    if (!isAgeEligible) {
      setError("Please confirm your 18+ eligibility before continuing.");
      handleResetAgeGate();
      return;
    }

    if (dob) {
      const ageCheck = calculateAge(dob);
      if (!ageCheck.valid || !ageCheck.isEligible) {
        const msg = ageCheck.error || "You must be at least 18 years of age to create an account.";
        setDobError(msg);
        setError(msg);
        handleResetAgeGate();
        return;
      }
    }

    if (!isAllowedEmailDomain(email)) {
      setError(EMAIL_PROVIDER_ERROR);
      return;
    }

    if (password.length < 6) {
      setPasswordError("Password must be at least 6 characters");
      return;
    }

    if (!agreedToTerms) {
      setError("Please agree to the Terms of Service and Privacy Policy to create an account.");
      return;
    }

    setSubmitting(true);
    try {
      const avatarUrlPayload = selectedAvatarUrl ? selectedAvatarUrl : undefined;
      const cleanEmail = email.trim().toLowerCase();
      if (isCustomAuthEnabled()) {
        await authClient.register({
          email: cleanEmail,
          password,
          dateOfBirth: dob,
          displayName: name.trim(),
          username: autoUsername,
          termsAgreed: true,
        });
        setSuccess("Account created! Please check your email inbox to verify your address.");
        setResendCooldown(60);
        return;
      }
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            name: name.trim(),
            full_name: name.trim(),
            display_name: name.trim(),
            username: autoUsername,
            terms_agreed: true,
            terms_agreed_at: new Date().toISOString(),
            ...(avatarUrlPayload ? { avatar_url: avatarUrlPayload } : {}),
          },
        },
      });

      let isDuplicateAccount = false;
      if (error) {
        const lowerMsg = (error.message || "").toLowerCase();
        const errCode = ((error as any).code || "").toLowerCase();
        if (
          lowerMsg.includes("already registered") ||
          lowerMsg.includes("already exists") ||
          errCode === "user_already_exists"
        ) {
          isDuplicateAccount = true;
        } else {
          if (error.message.includes(EMAIL_PROVIDER_ERROR)) {
            throw new Error(EMAIL_PROVIDER_ERROR);
          }
          throw error;
        }
      } else if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        isDuplicateAccount = true;
      }

      if (isDuplicateAccount) {
        // Send duplicate signup security alert email to existing account holder
        try {
          await fetch(`${serverPath}/api/auth/duplicate-signup-alert`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: cleanEmail }),
          });
        } catch (alertErr) {
          console.warn("Failed to dispatch duplicate signup security alert:", alertErr);
        }

        try {
          window.sessionStorage?.removeItem("cowatch_signup_age_eligible_expires_at");
          window.sessionStorage?.removeItem("cowatch_signup_terms_agreed");
        } catch {}

        setIsDuplicate(true);
        setSuccess("We've sent a confirmation link to your email address. Please confirm your email to sign in.");
        return;
      }

      // Handle custom avatar file upload / persistence
      if (customAvatarFile) {
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = reader.result as string;
          try {
            window.localStorage.setItem("cowatch-pending-avatar", dataUrl);
            window.localStorage.setItem("cowatch-pending-avatar-type", customAvatarFile.type);
          } catch (e) { }

          // If session returned immediately, upload via server-authorized signed URL
          if (data?.session?.user) {
            try {
              const { publicUrl } = await uploadAvatarViaServer(
                customAvatarFile,
                customAvatarFile.type,
                { accessToken: data.session.access_token },
              );
              if (publicUrl) {
                await updateUserProfile({ avatar_url: publicUrl });
                window.localStorage.removeItem("cowatch-pending-avatar");
                window.localStorage.removeItem("cowatch-pending-avatar-type");
              }
            } catch (err) {
              console.warn("Direct avatar upload warning:", err);
            }
          }
        };
        reader.readAsDataURL(customAvatarFile);
      }

      const params = new URLSearchParams(location.search);
      const redirect = params.get("redirect") || params.get("next") || "/";

      if (data.session) {
        try {
          window.sessionStorage?.removeItem("cowatch_signup_age_eligible_expires_at");
          window.sessionStorage?.removeItem("cowatch_signup_terms_agreed");
        } catch {}
        history.push(redirect);
        return;
      }

      try {
        window.sessionStorage?.removeItem("cowatch_signup_age_eligible_expires_at");
        window.sessionStorage?.removeItem("cowatch_signup_terms_agreed");
      } catch {}

      setSuccess("We've sent a confirmation link to your email address. Please confirm your email to sign in.");
      setResendCooldown(60);
    } catch (err: any) {
      console.error("Signup error:", err);
      setSuccess(null);
      setError(err?.message === EMAIL_PROVIDER_ERROR ? EMAIL_PROVIDER_ERROR : err?.message || "Unable to create your account.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = useCallback(async () => {
    if (isDuplicate || resendCooldown > 0 || !email) return;
    setError(null);
    try {
      if (isCustomAuthEnabled()) {
        await authClient.resendVerification(email.trim());
        setSuccess("Confirmation email resent. Please check your inbox.");
        setResendCooldown(60);
        return;
      }
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
      });
      if (error) {
        const lowerMsg = (error.message || "").toLowerCase();
        if (lowerMsg.includes("already") || lowerMsg.includes("registered") || lowerMsg.includes("exists")) {
          // Anti-enumeration: preserve standard feedback
          setSuccess("Confirmation email resent. Please check your inbox.");
          setResendCooldown(60);
          return;
        }
        throw error;
      }
      setSuccess("Confirmation email resent. Please check your inbox.");
      setResendCooldown(60);
    } catch (err: any) {
      console.error("Resend error:", err);
      setError(err.message);
    }
  }, [email, resendCooldown]);

  const enabledOptions = (config.VITE_AUTH_SIGNIN_METHODS || "google,email").split(",");

  return (
    <div style={{ width: "100%" }}>
      {!isAgeEligible ? (
        <>
          <Title
            order={2}
            ta="left"
            fw={900}
            style={{
              background: "linear-gradient(45deg, var(--color-violet), var(--color-pink))",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            Age verification
          </Title>
          <Text c="dimmed" size="sm" ta="left" mt={5}>
            CoWatch requires all account holders to be at least 18 years of age.
          </Text>

          <Paper withBorder p={20} mt={14} radius="lg" className={styles.authCard}>
            {error && <Alert color="red" mb="md" title="Error">{error}</Alert>}

            <form onSubmit={handleVerifyAge} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div className={styles.dateInputWrapper}>
                <PremiumDatePicker
                  label="Date of birth"
                  required
                  value={dob}
                  onChange={(val) => {
                    setDob(val);
                    if (dobError) setDobError(null);
                  }}
                  error={dobError}
                  maxDate={new Date().toISOString().split("T")[0]}
                />
                {/* Embedded input preserving type="date" and form autofill parity */}
                <input
                  type="date"
                  name="dob"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  style={{ display: "none" }}
                  tabIndex={-1}
                  aria-hidden="true"
                />
                <Text size="xs" c="dimmed" mt={4}>
                  Your date of birth is not stored, transmitted, or shared.
                </Text>
              </div>

              <Checkbox
                checked={agreedToTerms}
                onChange={(e) => {
                  setAgreedToTerms(e.currentTarget.checked);
                  if (termsError) setTermsError(null);
                }}
                error={termsError}
                color="violet"
                mt="xs"
                label={
                  <Text size="xs" c="dimmed">
                    I agree to the{" "}
                    <Link to="/terms" style={{ color: "var(--color-violet)", textDecoration: "underline" }} target="_blank" rel="noopener noreferrer">
                      Terms of Service
                    </Link>{" "}
                    and{" "}
                    <Link to="/privacy" style={{ color: "var(--color-violet)", textDecoration: "underline" }} target="_blank" rel="noopener noreferrer">
                      Privacy Policy
                    </Link>
                    .
                  </Text>
                }
              />

              <Button fullWidth type="submit" mt="md">
                Verify and continue
              </Button>
            </form>
          </Paper>
        </>
      ) : (
        <>
          <Title
            order={2}
            ta="left"
            fw={900}
            style={{
              background: "linear-gradient(45deg, var(--color-violet), var(--color-pink))",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            Create your account
          </Title>
          <Text c="dimmed" size="sm" ta="left" mt={5}>
            Join CoWatch to host watch parties and watch together with friends.
          </Text>

          <Paper withBorder p={20} mt={14} radius="lg" className={styles.authCard}>
            {error && <Alert color="red" mb="md" title="Error">{error}</Alert>}

            {success ? (
              <div>
                <Alert color="green" title="Check your email" mb={!isDuplicate ? "md" : 0}>{success}</Alert>
                {!isDuplicate && (
                  <Button fullWidth variant="default" onClick={handleResend} disabled={resendCooldown > 0}>
                    {resendCooldown > 0 ? `Resend available in ${resendCooldown}s` : "Resend confirmation email"}
                  </Button>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {/* 18+ eligibility confirmed internally */}

                {enabledOptions.includes("google") && (
                  <Button
                    leftSection={<IconBrandGoogleFilled />}
                    onClick={handleGoogleSignUp}
                    variant="default"
                    fullWidth
                    loading={googleLoading}
                  >
                    Continue with Google
                  </Button>
                )}

                {enabledOptions.includes("google") && enabledOptions.includes("email") && (
                  <Divider label="Or continue with email" labelPosition="center" my={2} />
                )}

                {enabledOptions.includes("email") && (
                  <form onSubmit={handleSignup} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div className={styles.avatarSection}>
                      <Tooltip label="Upload custom photo" withArrow position="top">
                        <button
                          type="button"
                          className={styles.avatarUploadTrigger}
                          onClick={handleUploadCustomPhoto}
                          aria-label="Upload custom photo"
                        >
                          <Avatar
                            src={activeAvatarPreview}
                            alt={name || "Profile avatar"}
                            size={42}
                            radius="50%"
                          />
                          <span className={styles.avatarUploadBadge}>
                            <IconPhoto size={11} stroke={2.5} />
                          </span>
                        </button>
                      </Tooltip>

                      <div className={styles.avatarDivider} />

                      <div className={styles.avatarPresetsInline}>
                        {SIGNUP_AVATAR_PRESETS.map((preset) => {
                          const isActive = selectedAvatarUrl === preset.url && !customAvatarFile;
                          return (
                            <Tooltip label={preset.label} key={preset.id} withArrow position="top">
                              <button
                                type="button"
                                onClick={() => handleSelectPreset(preset.url)}
                                className={`${styles.avatarPresetMini} ${isActive ? styles.avatarPresetMiniActive : ""}`}
                                aria-label={preset.label}
                              >
                                <Avatar src={preset.url} size={28} radius="50%" alt={preset.label} />
                              </button>
                            </Tooltip>
                          );
                        })}

                        {(customAvatarFile || (selectedAvatarUrl && selectedAvatarUrl !== SIGNUP_AVATAR_PRESETS[0].url)) && (
                          <Tooltip label="Reset avatar" withArrow position="top">
                            <button
                              type="button"
                              onClick={handleClearAvatar}
                              className={styles.avatarResetMini}
                              aria-label="Reset avatar"
                            >
                              <IconX size={12} stroke={2.5} />
                            </button>
                          </Tooltip>
                        )}
                      </div>
                    </div>

                    {avatarError && (
                      <Text size="xs" c="red" ta="center">
                        {avatarError}
                      </Text>
                    )}

                    <div>
                      <TextInput
                        label="Name"
                        placeholder="Your name"
                        required
                        value={name}
                        error={nameError || undefined}
                        onChange={(e) => {
                          setName(e.target.value);
                          if (nameError) setNameError(null);
                        }}
                      />
                    </div>
                    <div>
                      <TextInput label="Email" placeholder="your@email.com" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                      <Text size="xs" c="dimmed" mt={2} style={{ fontSize: "11px" }}>
                        Supported: Gmail, Outlook, Yahoo, Zoho, Proton
                      </Text>
                    </div>
                    <PasswordInput
                      label="Password"
                      placeholder="Your password"
                      required
                      value={password}
                      error={passwordError || undefined}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (passwordError) setPasswordError(null);
                      }}
                    />

                    <Checkbox
                      checked={agreedToTerms}
                      onChange={(e) => setAgreedToTerms(e.currentTarget.checked)}
                      color="violet"
                      mt={4}
                      label={
                        <Text size="xs" c="dimmed">
                          I agree to the{" "}
                          <Link to="/terms" style={{ color: "var(--color-violet)", textDecoration: "underline" }} target="_blank" rel="noopener noreferrer">
                            Terms of Service
                          </Link>{" "}
                          and{" "}
                          <Link to="/privacy" style={{ color: "var(--color-violet)", textDecoration: "underline" }} target="_blank" rel="noopener noreferrer">
                            Privacy Policy
                          </Link>
                          .
                        </Text>
                      }
                    />

                    <Button fullWidth type="submit" mt="xs" loading={submitting}>Create account</Button>
                  </form>
                )}
              </div>
            )}
          </Paper>
        </>
      )}

      <Text size="xs" ta="center" mt="xs" c="dimmed">
        Already have an account?{" "}
        <Link to={{ pathname: "/login", search: location.search }} style={{ color: "var(--color-violet)", textDecoration: "underline", fontWeight: 600 }}>
          Sign in
        </Link>
      </Text>
    </div>
  );
};
