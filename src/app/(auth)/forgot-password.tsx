// src/app/(auth)/forgot-password.tsx
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import { requestRiderPasswordReset } from '../../services/auth';

const RESEND_COOLDOWN_SECONDS = 60;

export default function ForgotPasswordScreen() {
  const { theme } = useTheme();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((prev) => prev - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleSubmit = async () => {
    setError('');
    if (loading || cooldown > 0) return;

    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid registered email address.');
      return;
    }

    setLoading(true);
    try {
      await requestRiderPasswordReset(cleanEmail);
      // Generic non-enumerating success state.
      setSent(true);
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/rate limit|too many/i.test(msg)) {
        setError('Too many requests. Please wait a minute before trying again.');
      } else if (/network|fetch/i.test(msg)) {
        setError('Network error. Please check your internet connection and try again.');
      } else {
        // Avoid enumerating whether an account exists for other auth responses.
        setSent(true);
        setCooldown(RESEND_COOLDOWN_SECONDS);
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
          <Text style={{ fontSize: 14, color: theme.textMuted, marginTop: 8, textAlign: 'center', lineHeight: 20 }}>
            Enter your registered email address. We'll send you a secure link to reset your password.
          </Text>
        </View>

        <View style={{ backgroundColor: theme.cardBg, borderRadius: 24, padding: 24, borderWidth: 1, borderColor: theme.border }}>
          {error ? (
            <View style={{ backgroundColor: '#FEF2F2', borderColor: '#FECACA', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 16 }}>
              <Text style={{ color: '#B91C1C', fontSize: 13 }}>{error}</Text>
            </View>
          ) : null}

          {sent ? (
            <View>
              <View style={{ backgroundColor: '#F0FDF4', borderColor: '#BBF7D0', borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 16 }}>
                <Text style={{ color: '#15803D', fontSize: 14, fontWeight: '700', marginBottom: 4 }}>Email Sent</Text>
                <Text style={{ color: '#166534', fontSize: 13, lineHeight: 19 }}>
                  If an account exists for these details, you'll receive a password reset email. Open the link on this phone to set a new password.
                </Text>
              </View>

              <TouchableOpacity
                onPress={handleSubmit}
                disabled={loading || cooldown > 0}
                style={{ borderWidth: 1.5, borderColor: '#2ECC71', height: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center', opacity: loading || cooldown > 0 ? 0.6 : 1 }}
              >
                <Text style={{ color: '#2ECC71', fontWeight: 'bold', fontSize: 14 }}>
                  {cooldown > 0 ? `Resend in ${cooldown}s` : 'Send Reset Link Again'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View>
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600', marginBottom: 8 }}>Email Address</Text>
              <TextInput
                placeholder="Enter your registered email"
                placeholderTextColor={theme.textMuted}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                editable={!loading}
                style={{ backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.border, padding: 16, borderRadius: 12, color: theme.text, fontSize: 15, marginBottom: 20 }}
              />

              <TouchableOpacity
                onPress={handleSubmit}
                disabled={loading}
                style={{ backgroundColor: '#2ECC71', height: 56, borderRadius: 12, alignItems: 'center', justifyContent: 'center', opacity: loading ? 0.7 : 1 }}
              >
                {loading ? <ActivityIndicator color="#0D0D0D" /> : <Text style={{ color: '#0D0D0D', fontWeight: 'bold', fontSize: 16 }}>Send Reset Link</Text>}
              </TouchableOpacity>
            </View>
          )}

          <TouchableOpacity onPress={() => router.replace('/(auth)/login' as any)} style={{ marginTop: 20, alignItems: 'center' }}>
            <Text style={{ color: '#A8E63A', fontSize: 14, fontWeight: '600' }}>Back to Login</Text>
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
