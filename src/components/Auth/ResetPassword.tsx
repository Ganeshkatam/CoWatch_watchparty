import React, { useState, useEffect } from "react";
import { useHistory } from "react-router-dom";
import {
  PasswordInput,
  Button,
  Container,
  Paper,
  Title,
  Text,
  Alert,
  Center,
} from "@mantine/core";
import { IconShieldCheck } from "@tabler/icons-react";
import { supabase } from "../../utils/supabaseClient";
import { authClient, isCustomAuthEnabled } from "../../utils/authClient";
import styles from "./AuthShell.module.css";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";
import { USER_MESSAGES } from "../../utils/userMessages";

export const ResetPassword = () => {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const history = useHistory();

  useDocumentMetadata({
    title: "Reset Password",
    description: "Create a new password for your CoWatch account.",
    noIndex: true,
  });

  useEffect(() => {
    // Supabase will automatically parse the hash containing the recovery token
    // and establish a session. We can listen for the hash change or just rely on
    // supabase.auth.onAuthStateChange in App, but here we just need to ensure
    // we have a session to update the password.
    
    // Check if we have an active session (user followed the email link)
    const checkSession = async () => {
      if (isCustomAuthEnabled()) {
        const token = new URLSearchParams(window.location.search).get("token");
        if (!token) setError(USER_MESSAGES.AUTH_RESET_TOKEN_EXPIRED.message);
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setError(USER_MESSAGES.AUTH_RESET_TOKEN_EXPIRED.message);
      }
    };
    checkSession();
  }, []);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setConfirmError("");
    
    if (password !== confirmPassword) {
      setConfirmError("Passwords do not match");
      return;
    }

    try {
      if (isCustomAuthEnabled()) {
        const token = new URLSearchParams(window.location.search).get("token") || "";
        if (!token) throw new Error(USER_MESSAGES.AUTH_RESET_TOKEN_EXPIRED.message);
        await authClient.resetPassword(token, password);
      } else {
        const { error } = await supabase.auth.updateUser({
          password: password,
        });
        if (error) throw error;
      }
      
      // Successfully updated password, show success state
      setSuccess(true);
    } catch (err: unknown) {
      console.error("Password update error:", err);
      setError(err instanceof Error ? err.message : "Failed to update password.");
    }
  };

  return (
    <div style={{ width: "100%" }}>
      <Center mb={20}>
        <div style={{ 
          background: "var(--surface-hover)", 
          padding: "16px", 
          borderRadius: "50%",
          display: "flex"
        }}>
          <IconShieldCheck size={32} color="var(--color-teal)" />
        </div>
      </Center>
      <Title order={2} ta="center" fw={800}>Choose a new password</Title>
      <Text c="dimmed" size="sm" ta="center" mt={5}>
        Enter your new password below.
      </Text>

      <Paper 
        withBorder
        p={30} 
        mt={30} 
        radius="lg" 
        className={styles.authCard}
      >
        {error && (
          <Alert color="red" mb="md" title="Error">
            {error}
          </Alert>
        )}
        
        {success ? (
          <div>
            <Alert color="green" title="Password updated" mb="md">
              Your password has been changed successfully.
            </Alert>
            <Button onClick={() => history.push("/login")} fullWidth>
              Sign in
            </Button>
          </div>
        ) : (
          <form onSubmit={handleUpdate} style={{ display: "flex", flexDirection: "column", gap: "15px" }}>
            <PasswordInput
              label="New Password"
              placeholder="New password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <PasswordInput
              label="Confirm New Password"
              placeholder="Confirm new password"
              required
              value={confirmPassword}
              error={confirmError || undefined}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (confirmError) setConfirmError("");
              }}
            />
            <Button
              fullWidth
              type="submit"
              mt="md"
              disabled={!!error && error === USER_MESSAGES.AUTH_RESET_TOKEN_EXPIRED.message}
            >
              Update password
            </Button>
          </form>
        )}
      </Paper>
    </div>
  );
};
