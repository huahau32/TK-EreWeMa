const STORAGE_KEY = 'fmQrLicense';
const PUBLIC_KEY = {
  kty: 'EC',
  crv: 'P-256',
  x: '3FpIOmVVYMX4bXTFdxW0cl97e_DzVrBbypiliKcuuVI',
  y: 'RTnvYV-7NzW0t_d2-Gl82W9PwTg2-S9-vW7Fvpdqeu4'
};
let verifier;

const decode = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));

const verifyCode = async (code) => {
  if (typeof code !== 'string' || code.length > 512 || !/^TKQR1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(code)) {
    return { status: 'invalid' };
  }
  const [, body, proof] = code.split('.');
  try {
    const payload = decode(body);
    const signature = decode(proof);
    if (signature.length !== 64) return { status: 'invalid' };
    verifier ??= crypto.subtle.importKey('jwk', PUBLIC_KEY, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await verifier, signature, payload)) {
      return { status: 'invalid' };
    }
    const { id, expiresAt } = JSON.parse(new TextDecoder().decode(payload));
    if (typeof id !== 'string' || !id || !Number.isSafeInteger(expiresAt) || expiresAt < 0 || !Number.isFinite(new Date(expiresAt).getTime())) {
      return { status: 'invalid' };
    }
    if (expiresAt !== 0 && expiresAt <= Date.now()) return { status: 'expired' };
    return { status: 'active', expiresAt };
  } catch {
    return { status: 'invalid' };
  }
};

const getLicenseStatus = async () => {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const code = stored[STORAGE_KEY];
  return code ? verifyCode(code) : { status: 'required' };
};

const activate = async (code) => {
  const result = await verifyCode(code);
  if (result.status === 'active') await chrome.storage.local.set({ [STORAGE_KEY]: code });
  return result;
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let operation;
  if (message?.type === 'fmQrLicenseStatus') {
    operation = getLicenseStatus();
  } else if (message?.type === 'fmQrActivateLicense' && sender.url === chrome.runtime.getURL('popup.html')) {
    operation = activate(message.code);
  } else {
    return false;
  }
  operation.then(sendResponse, () => sendResponse({ status: 'error' }));
  return true;
});
