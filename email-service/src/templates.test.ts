import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEmailTemplate, renderDuplicateSignupSecurityAlert } from './templates.ts';
import type { EmailServiceConfig } from './config.ts';

const config: EmailServiceConfig = {
  nodeEnv: 'test', host: '127.0.0.1', port: 8090, appUrl: 'https://cowatch.example',
  hostApiUrl: 'https://api.cowatch.example', hostApiSecret: 'x'.repeat(32),
  serviceApiSecret: 'y'.repeat(32), workerIntervalMs: 15000, workerBatchSize: 10,
  workerConcurrency: 5, defaultProvider: 'zeptomail',
  fromName: 'CoWatch',
  identities: {},
  profileSenders: {
    transactional_default: 'noreply@cowatch.grkone.in',
    transactional_security: 'security@cowatch.grkone.in',
    transactional_invitation: 'rooms@cowatch.grkone.in',
    transactional_system: 'noreply@cowatch.grkone.in',
  },
  profileBindings: {
    transactional_default: 'noreply', transactional_security: 'security',
    transactional_invitation: 'rooms', transactional_system: 'noreply',
  },
  bindingProviders: {},
  zeptomailApiUrl: 'https://api.zeptomail.in/v1.1/email',
  zeptomailKeys: {},
  zeptomailApiUrls: {},
  zeptomailBounceAddresses: {},
};

test('room invitation escapes user content and rejects unsafe URLs', () => {
  const rendered = renderEmailTemplate('room-invitation', {
    roomTitle: '<script>alert(1)</script>',
    inviterName: 'Alice & Bob',
    roomUrl: 'https://cowatch.example/join/room-1',
  });
  assert.ok(rendered);
  assert.ok(!rendered.html.includes('<script>'));
  assert.ok(rendered.html.includes('&lt;script&gt;'));
  assert.ok(!rendered.html.includes('{{preferencesUrl}}'));
  assert.ok(rendered.html.includes('rooms@cowatch.grkone.in'));
  assert.ok(rendered.text.includes('rooms@cowatch.grkone.in'));
  assert.throws(() => renderEmailTemplate('ROOM_INVITATION', {
    roomTitle: 'Room', inviterName: 'Alice', roomUrl: 'javascript:alert(1)',
  }), /INVALID_TEMPLATE_URL/);
});

test('unknown template is rejected without rendering arbitrary markup', () => {
  assert.equal(renderEmailTemplate('CUSTOM_HTML', { html: '<script>' }), null);
});

test('duplicate signup alert contains safe links and no account confirmation link', () => {
  const rendered = renderDuplicateSignupSecurityAlert(
    'person@example.com',
    '<script>',
    new Date('2026-09-15T12:00:00Z'),
    config,
  );
  assert.ok(rendered.html.includes('&lt;script&gt;'));
  assert.ok(rendered.html.includes('https://cowatch.example/login'));
  assert.ok(rendered.html.includes('https://cowatch.example/reset-password'));
  assert.ok(!rendered.html.toLowerCase().includes('confirm your account'));
  assert.ok(rendered.html.includes('security@cowatch.grkone.in'));
  assert.ok(rendered.text.includes('security@cowatch.grkone.in'));
  assert.ok(rendered.text.includes('person@example.com'));
});

test('room-started template rejects insecure URLs in production', () => {
  assert.throws(() => renderEmailTemplate('ROOM_STARTED', {
    roomTitle: 'Room', roomUrl: 'http://cowatch.example/room/1',
  }, 'production'), /INVALID_TEMPLATE_URL/);
});

test('template sender policy restricts each template to its authorized profile', async () => {
  const { isTemplateAllowedForProfile } = await import('./templates.ts');
  assert.equal(isTemplateAllowedForProfile('ROOM_INVITATION', 'transactional_invitation'), true);
  assert.equal(isTemplateAllowedForProfile('ROOM_STARTED', 'transactional_invitation'), true);
  assert.equal(isTemplateAllowedForProfile('ROOM_INVITATION', 'transactional_default'), false);
  assert.equal(isTemplateAllowedForProfile('SYSTEM_ANNOUNCEMENT', 'transactional_system'), true);
  assert.equal(isTemplateAllowedForProfile('SYSTEM_ANNOUNCEMENT', 'transactional_security'), false);
});

test('system announcement footer directs support enquiries to support@cowatch.grkone.in', () => {
  const rendered = renderEmailTemplate('SYSTEM_ANNOUNCEMENT', {
    subject: 'Platform update',
    body: 'Maintenance completed.',
  });
  assert.ok(rendered);
  assert.ok(rendered.html.includes('support@cowatch.grkone.in'));
  assert.ok(rendered.text.includes('support@cowatch.grkone.in'));
});

test('auth templates render cleanly, enforce HTTPS in production, and bind strictly to transactional_security', async () => {
  const { isTemplateAllowedForProfile } = await import('./templates.ts');
  for (const key of ['AUTH_VERIFY_EMAIL', 'AUTH_RESET_PASSWORD', 'AUTH_SECURITY_ALERT']) {
    assert.equal(isTemplateAllowedForProfile(key, 'transactional_security'), true);
    assert.equal(isTemplateAllowedForProfile(key, 'transactional_default'), false);
    assert.equal(isTemplateAllowedForProfile(key, 'transactional_invitation'), false);
  }
  const verify = renderEmailTemplate('auth_verify_email', {
    actionUrl: 'https://cowatch.grkone.in/verify-email?token=abc',
  }, 'production');
  assert.ok(verify && verify.html.includes('Verify Email') && verify.text.includes('token=abc'));

  const reset = renderEmailTemplate('auth_reset_password', {
    actionUrl: 'https://cowatch.grkone.in/reset-password?token=xyz',
  }, 'production');
  assert.ok(reset && reset.html.includes('Reset Password') && reset.text.includes('token=xyz'));

  assert.throws(() => renderEmailTemplate('AUTH_RESET_PASSWORD', {
    actionUrl: 'http://cowatch.grkone.in/reset-password?token=xyz',
  }, 'production'), /INVALID_TEMPLATE_URL/);

  const alert = renderEmailTemplate('auth_security_alert', {
    eventTitle: 'Password Changed',
    message: 'Your password was updated.',
    actionUrl: 'https://cowatch.grkone.in/settings/security',
  }, 'production');
  assert.ok(alert && alert.subject.includes('Password Changed') && alert.html.includes('security@cowatch.grkone.in'));
});
