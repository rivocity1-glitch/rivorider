// src/app/(auth)/reset-password.tsx
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import { supabase } from '../../lib/supabase';
import { updateRiderPassword } from '../../services/auth';

type RecoveryState = 'checking' | 'ready' | 'invalid' | 'success';

export default function ResetPasswordScreen() {
  const { theme } = useTheme();
  const params = useLocalSearchParams<{ recoveryError?: string }>();

  const [state, setState] = useState<RecoveryState>('checking');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;

    async function verifySession() {
      if (params.recoveryError === 'expired') {
        if (mounted) {
          setError('This password reset link is invalid or has expired. Please request a new link.');
          setState('invalid');
        }
        return;
      }

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!mounted) return;
        setState(session?.user ? 'ready' : 'invalid');
      } catch {
        if (mounted) setState('invalid');
      }
    }

    void verifySession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if ((event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') && session?.user) {
        setError('');
        setState('ready');
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [params.recoveryError]);

  const handleSubmit = async () => {
    setError('');
    if (loading) return;

    // Preserves the existing Rider password policy: exactly 6 characters.
    if (password.length !== 6) {
      setError('Password must be exactly 6 characters. Any letters, numbers or symbols are allowed.');
      return;
    }

    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await updateRiderPassword(password);
      setPassword('');
      setConfirmPassword('');
      await supabaseSignOutSafely();
      setState('success');
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/session|jwt|expired|not authenticated/i.test(msg)) {
        setState('invalid');
        setError('This password reset link is invalid or has expired. Please request a new link.');
      } else {
        setError(msg || 'Unable to update your password.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
        <View style={{ alignItems: 'center', marginBottom: 32 }}>
          <Text style={{ fontSize: 32, fontWeight: 'bold', color: theme.text }}>
            Rivo <Text style={{ color: '#2ECC71' }}>Rider</Text>
          </Text>
          <Text style={{ fontSize: 15, color: theme.textMuted, marginTop: 8, textAlign: 'center' }}>
            Create a new password for your RivoCity account.
          </Text>
        </View>

        <View style={{ backgroundColor: theme.cardBg, borderRadius: 24, padding: 24, borderWidth: 1, borderColor: theme.border }}>
          {state === 'checking' ? (
            <View style={{ alignItems: 'center', paddingVertical: 20 }}>
              <ActivityIndicator size="large" color="#2ECC71" />
              <Text style={{ color: theme.textMuted, fontSize: 13, marginTop: 12 }}>Verifying recovery link…</Text>
            </View>
          ) : state === 'success' ? (
            <View style={{ alignItems: 'center' }}>
              <Text style={{ color: '#2ECC71', fontSize: 20, fontWeight: 'bold', marginBottom: 8 }}>Password Updated</Text>
              <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 20, marginBottom: 22 }}>
                Your password has been updated successfully. You can now sign in with your new password.
              </Text>
              <TouchableOpacity
                onPress={() => router.replace('/(auth)/login' as any)}
                style={{ width: '100%', backgroundColor: '#2ECC71', height: 54, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={{ color: '#0D0D0D', fontWeight: 'bold', fontSize: 16 }}>Back to Login</Text>
              </TouchableOpacity>
            </View>
          ) : state === 'invalid' ? (
            <View style={{ alignItems: 'center' }}>
              <Text style={{ color: '#EF4444', fontSize: 18, fontWeight: 'bold', marginBottom: 8 }}>Link Invalid or Expired</Text>
              <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 20, marginBottom: 22 }}>
                {error || 'This password reset link is invalid or has expired. Please request a new link.'}
              </Text>
              <TouchableOpacity
                onPress={() => router.replace('/(auth)/forgot-password' as any)}
                style={{ width: '100%', backgroundColor: '#2ECC71', height: 54, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={{ color: '#0D0D0D', fontWeight: 'bold', fontSize: 15 }}>Request New Reset Link</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => router.replace('/(auth)/login' as any)} style={{ marginTop: 16 }}>
                <Text style={{ color: '#A8E63A', fontSize: 14, fontWeight: '600' }}>Back to Login</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View>
              {error ? (
                <View style={{ backgroundColor: '#FEF2F2', borderColor: '#FECACA', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 16 }}>
                  <Text style={{ color: '#B91C1C', fontSize: 13 }}>{error}</Text>
                </View>
              ) : null}

              <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600', marginBottom: 8 }}>New Password</Text>
              <View style={{ position: 'relative', marginBottom: 18 }}>
                <TextInput
                  placeholder="6 characters"
                  placeholderTextColor={theme.textMuted}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  maxLength={6}
                  editable={!loading}
                  style={{ backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.border, padding: 16, paddingRight: 60, borderRadius: 12, color: theme.text, fontSize: 15 }}
                />
                <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={{ position: 'absolute', right: 16, top: 16 }}>
                  <Text style={{ color: '#2ECC71', fontSize: 14, fontWeight: '600' }}>{showPassword ? 'HIDE' : 'SHOW'}</Text>
                </TouchableOpacity>
              </View>

              <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600', marginBottom: 8 }}>Confirm Password</Text>
              <View style={{ position: 'relative', marginBottom: 20 }}>
                <TextInput
                  placeholder="Enter it again"
                  placeholderTextColor={theme.textMuted}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  secureTextEntry={!showConfirmPassword}
                  autoCapitalize="none"
                  maxLength={6}
                  editable={!loading}
                  style={{ backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.border, padding: 16, paddingRight: 60, borderRadius: 12, color: theme.text, fontSize: 15 }}
                />
                <TouchableOpacity onPress={() => setShowConfirmPassword(!showConfirmPassword)} style={{ position: 'absolute', right: 16, top: 16 }}>
                  <Text style={{ color: '#2ECC71', fontSize: 14, fontWeight: '600' }}>{showConfirmPassword ? 'HIDE' : 'SHOW'}</Text>
                </TouchableOpacity>
              </View>

              <Text style={{ color: theme.textMuted, fontSize: 12, lineHeight: 18, marginBottom: 20 }}>
                Use exactly 6 characters. Letters, numbers and symbols are all allowed.
              </Text>

              <TouchableOpacity
                onPress={handleSubmit}
                disabled={loading}
                style={{ backgroundColor: '#2ECC71', height: 56, borderRadius: 12, alignItems: 'center', justifyContent: 'center', opacity: loading ? 0.7 : 1 }}
              >
                {loading ? <ActivityIndicator color="#0D0D0D" /> : <Text style={{ color: '#0D0D0D', fontWeight: 'bold', fontSize: 16 }}>Update Password</Text>}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

async function supabaseSignOutSafely() {
  const { unregisterRiderPushToken } = await import('../../lib/fcmPushNotifications');
  try {
    await unregisterRiderPushToken();
  } catch (pushCleanupError) {
    console.warn('Rider push-token cleanup failed:', pushCleanupError);
  }
  await supabase.auth.signOut();
}
