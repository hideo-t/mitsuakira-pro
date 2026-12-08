/**
 * ロゴデザイン公募の受付。
 *
 * サイトの応募フォーム（index.html #logo-contest）から作品ファイルと応募者情報を受け取り、
 *   1. 作品を Google ドライブのフォルダに保存
 *   2. スプレッドシートの logo_entries シートに1行追加
 *   3. 応募者へ受付メールを自動送信
 *   4. 事務所へ通知
 * を行う。応募一覧は管理画面の「ロゴ応募」で見られる。
 */

const SHEET_LOGO_ENTRIES = 'logo_entries';
const LOGO_FOLDER_NAME = '三晶プロダクション ロゴ公募 応募作品';
const LOGO_FOLDER_PROP = 'LOGO_FOLDER_ID';

// 締め切り：令和9年（2027年）1月10日 必着（日本時間の終わりまで受け付ける）
const LOGO_DEADLINE = new Date('2027-01-10T23:59:59+09:00');
const LOGO_MAX_FILES_PER_PERSON = 3;
const LOGO_MAX_FILE_BYTES = 10 * 1024 * 1024;
const LOGO_ALLOWED_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/pdf': 'pdf'
};

const LOGO_HEADERS = [
  'entry_id', 'submitted_at', 'name', 'age', 'address', 'phone', 'email',
  'concept', 'guardian_consent', 'file_count', 'file_urls', 'folder_url', 'status', 'notes'
];

function getLogoSheet_() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = ss.getSheetByName(SHEET_LOGO_ENTRIES);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_LOGO_ENTRIES);
    sheet.appendRow(LOGO_HEADERS);
    sheet.getRange(1, 1, 1, LOGO_HEADERS.length)
      .setFontWeight('bold')
      .setBackground('#1A2840')
      .setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * 応募作品の保存先フォルダ。初回だけ作り、管理者マスタの全員に閲覧権限を付ける
 * （スクリプトの持ち主以外の管理者も、管理画面のリンクから作品を開けるように）。
 */
function getLogoFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(LOGO_FOLDER_PROP);
  if (id) {
    try {
      return DriveApp.getFolderById(id);
    } catch (e) {
      console.warn('保存済みのロゴ応募フォルダが開けないため作り直します: ' + e);
    }
  }

  const folder = DriveApp.createFolder(LOGO_FOLDER_NAME);
  props.setProperty(LOGO_FOLDER_PROP, folder.getId());

  adminEmails_().forEach(function (address) {
    try {
      folder.addViewer(address);
    } catch (e) {
      console.warn('ロゴ応募フォルダを ' + address + ' に共有できませんでした: ' + e);
    }
  });
  return folder;
}

function adminEmails_() {
  const sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_ADMIN);
  if (!sheet) return [];
  return sheet.getDataRange().getValues().slice(1)
    .map(function (row) { return String(row[0] || '').trim(); })
    .filter(isValidEmail_);
}

function logoEntryError_(message) {
  return { success: false, message: message };
}

/**
 * 応募の受付。doPost の action: 'submitLogoEntry' から呼ばれる。
 * @param {Object} data { name, age, address, phone, email, concept, guardianConsent,
 *                        agree, website(ボット除け・空のはず), files: [{ name, type, data(base64) }] }
 */
function submitLogoEntry(data) {
  // ボット除け：人間には見えない欄が埋まっていたら、受け付けたふりをして何もしない
  if (data.website) return { success: true, entryId: '' };

  if (new Date() > LOGO_DEADLINE) {
    return logoEntryError_('ロゴデザインの募集は締め切りました（令和9年1月10日必着）。');
  }

  const name = String(data.name || '').trim();
  const age = parseInt(data.age, 10);
  const address = String(data.address || '').trim();
  const phone = String(data.phone || '').trim();
  const email = String(data.email || '').trim();
  const concept = String(data.concept || '').trim();
  const files = Array.isArray(data.files) ? data.files : [];

  if (!name || !address || !phone || !email || !concept) {
    return logoEntryError_('未入力の項目があります。');
  }
  if (!isValidEmail_(email)) return logoEntryError_('メールアドレスの形式が正しくありません。');
  if (!(age >= 0 && age <= 120)) return logoEntryError_('年齢を数字で入力してください。');
  if (age < 18 && !data.guardianConsent) {
    return logoEntryError_('18歳未満の方は、保護者の同意が必要です。');
  }
  if (!data.agree) return logoEntryError_('応募規約への同意が必要です。');
  if (!files.length) return logoEntryError_('作品ファイルを添付してください。');
  if (files.length > LOGO_MAX_FILES_PER_PERSON) {
    return logoEntryError_('作品はお一人様' + LOGO_MAX_FILES_PER_PERSON + '点までです。');
  }

  const blobs = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i] || {};
    const ext = LOGO_ALLOWED_TYPES[f.type];
    if (!ext) return logoEntryError_('PNG・JPG・PDF 以外のファイルは受け付けていません（' + (f.name || '') + '）。');
    const bytes = Utilities.base64Decode(String(f.data || ''));
    if (!bytes.length) return logoEntryError_('ファイルが空です（' + (f.name || '') + '）。');
    if (bytes.length > LOGO_MAX_FILE_BYTES) {
      return logoEntryError_('1ファイル10MBまでです（' + (f.name || '') + '）。');
    }
    blobs.push({ bytes: bytes, type: f.type, ext: ext, original: String(f.name || '') });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let entryId, fileUrls, folderUrl;
  try {
    const sheet = getLogoSheet_();
    const rows = sheet.getDataRange().getValues().slice(1);

    // 1人3点まで：同じメールアドレスのこれまでの点数と合わせて数える
    const already = rows
      .filter(function (r) { return String(r[6]).toLowerCase() === email.toLowerCase() && r[12] !== 'withdrawn'; })
      .reduce(function (sum, r) { return sum + (Number(r[9]) || 0); }, 0);
    if (already + blobs.length > LOGO_MAX_FILES_PER_PERSON) {
      return logoEntryError_('作品はお一人様' + LOGO_MAX_FILES_PER_PERSON + '点までです。これまでに' +
        already + '点ご応募いただいています。');
    }

    entryId = 'LG-' + ('000' + (rows.length + 1)).slice(-4);
    const folder = getLogoFolder_();
    folderUrl = folder.getUrl();
    fileUrls = blobs.map(function (b, i) {
      const fileName = entryId + '_' + name + '_' + (i + 1) + '.' + b.ext;
      const file = folder.createFile(Utilities.newBlob(b.bytes, b.type, fileName));
      file.setDescription('元のファイル名: ' + b.original + ' / 応募者: ' + name + ' <' + email + '>');
      return file.getUrl();
    });

    sheet.appendRow([
      entryId,
      Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss'),
      name, age, address, "'" + phone, email, concept,
      age < 18 ? '同意あり' : '',
      blobs.length, fileUrls.join('\n'), folderUrl, 'received', ''
    ]);
  } finally {
    lock.releaseLock();
  }

  // 受付メールと通知は、失敗しても応募自体は成立させる
  try {
    sendLogoEntryReceipt_({ entryId: entryId, name: name, email: email, concept: concept,
      fileNames: blobs.map(function (b) { return b.original; }) });
  } catch (e) {
    console.error('ロゴ応募の受付メール送信に失敗: ' + e);
    notifyAdmins_('error', 'ロゴ応募の受付メール送信に失敗',
      '受付番号 ' + entryId + '（' + name + ' <' + email + '>）への受付メールが送れませんでした。\n' + e);
  }
  try {
    notifyLogoEntry_({ entryId: entryId, name: name, age: age, email: email, phone: phone,
      concept: concept, fileUrls: fileUrls, folderUrl: folderUrl });
  } catch (e) {
    console.error('ロゴ応募の通知に失敗: ' + e);
  }

  return { success: true, entryId: entryId };
}

function sendLogoEntryReceipt_(info) {
  const subject = '【三晶プロダクション】ロゴデザインのご応募を受け付けました（' + info.entryId + '）';
  const body = info.name + ' 様\n\n' +
    'このたびは、三晶プロダクション ロゴデザイン公募にご応募いただき、誠にありがとうございます。\n' +
    '以下の内容で受け付けました。\n\n' +
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
    '■ 受付番号　' + info.entryId + '\n' +
    '■ 作品　　　' + info.fileNames.length + '点\n' +
    info.fileNames.map(function (n) { return '　・' + n; }).join('\n') + '\n' +
    '■ 作品コンセプト\n' + info.concept + '\n' +
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n' +
    '締め切り：令和9年（2027年）1月10日（日）必着\n' +
    '結果発表：採用者には事前にご連絡のうえ、2027年1月17日の「三晶プロダクション開幕の宴」で発表いたします。\n\n' +
    'お問い合わせの際は、受付番号をお知らせください。\n' +
    'このメールに返信すると、三晶プロダクションに届きます。\n\n' +
    mailSignature_();
  sendOfficialMail_(info.email, subject, body);
}

function notifyLogoEntry_(info) {
  const lines = [
    'ロゴデザイン公募に応募がありました。',
    '',
    '受付番号：' + info.entryId,
    'お名前：' + info.name + '（' + info.age + '歳）',
    'メール：' + info.email,
    '電話：' + info.phone,
    '',
    '作品コンセプト：',
    info.concept,
    '',
    '作品ファイル：',
    info.fileUrls.join('\n'),
    '',
    '応募作品フォルダ：' + info.folderUrl,
    '一覧は管理画面の「ロゴ応募」から確認できます。'
  ];
  // 専用の通知先が空なら、公演申し込みの通知先に送る
  const kind = parseRecipients_(getSetting_('notify_logo_to', '')).length ? 'logo' : 'reservation';
  return notifyAdmins_(kind, 'ロゴ応募：' + info.name + '（' + info.entryId + '）', lines.join('\n'));
}

/**
 * 管理画面用の応募一覧。新しい順。
 */
function getLogoEntries() {
  const values = getLogoSheet_().getDataRange().getDisplayValues();
  const headers = values[0];
  return values.slice(1).map(function (row) {
    const entry = {};
    headers.forEach(function (h, i) { entry[h] = row[i]; });
    entry.file_urls = String(entry.file_urls || '').split('\n').filter(String);
    return entry;
  }).reverse();
}

/**
 * GASエディタで1回実行すると、Drive の権限承認と保存先フォルダの作成をまとめて済ませる。
 */
function setupLogoContest() {
  getLogoSheet_();
  ensureSettingsSheet_();
  const folder = getLogoFolder_();
  console.log('応募作品の保存先: ' + folder.getUrl());
}
