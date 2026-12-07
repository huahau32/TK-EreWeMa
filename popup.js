const KEY = 'fmQrKeep';
const $ = (id) => document.getElementById(id);

let settings = { enabled: true, forceShow: true, float: true, autoOpen: true };

const syncUI = () => {
  $('enabled').checked = !!settings.enabled;
  $('forceShow').checked = !!settings.forceShow;
  $('float').checked = !!settings.float;
  $('autoOpen').checked = !!settings.autoOpen;
};

['enabled', 'forceShow', 'float', 'autoOpen'].forEach((id) => {
  $(id).addEventListener('change', (e) => {
    settings[id] = e.target.checked;
    chrome.storage.local.set({ [KEY]: settings });
  });
});

chrome.storage.local.get(KEY, (res) => {
  if (res && res[KEY]) settings = Object.assign({}, settings, res[KEY]);
  syncUI();
});

const showLicense = (result, current = result) => {
  const { status, expiresAt } = result || {};
  const currentActive = current?.status === 'active' && (current.expiresAt === 0 || current.expiresAt > Date.now());
  $('settings').hidden = !currentActive;
  if (status === 'active' && currentActive) {
    $('license-status').textContent = expiresAt === 0 ? '已激活，长期有效。' :
      `已激活，有效至 ${new Date(expiresAt).toLocaleString('zh-CN', { hour12: false })}。`;
  } else if (!status || status === 'error') {
    $('license-status').textContent = '暂时无法校验卡密，请重试。';
  } else if (status === 'expired' || status === 'active') {
    $('license-status').textContent = '卡密已到期，请更换卡密。';
  } else if (status === 'invalid') {
    $('license-status').textContent = '卡密无效，请检查是否完整。';
  } else {
    $('license-status').textContent = '激活后可使用二维码功能。';
  }
};

const initializeLicense = async () => {
  try {
    showLicense(await chrome.runtime.sendMessage({ type: 'fmQrLicenseStatus' }));
  } catch {
    showLicense(null);
  } finally {
    $('activate').disabled = false;
  }
};

$('activation').addEventListener('submit', async (event) => {
  event.preventDefault();
  if ($('activate').disabled) return;
  $('activate').disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'fmQrActivateLicense', code: $('card').value.trim() });
    if (result?.status === 'active') {
      $('card').value = '';
      showLicense(result);
    } else {
      const current = await chrome.runtime.sendMessage({ type: 'fmQrLicenseStatus' });
      showLicense(result, current);
    }
  } catch {
    showLicense(null);
  } finally {
    $('activate').disabled = false;
  }
});

void initializeLicense();
