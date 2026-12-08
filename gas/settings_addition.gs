/**
 * 三晶プロダクション ─ 基本情報・通知先の設定
 * ============================================================
 * supporter-registration.gs と同じプロジェクトに追加するファイル。
 * payment_addition.gs と同じ扱いで、GASエディタに新しいファイルとして貼り付けます。
 *
 * このファイルが担当するもの
 *   1. settings シート（キー・値の1枚）の作成と読み書き
 *   2. 管理画面「基本情報設定」からの取得・保存
 *   3. 予約や会員登録が入ったときの、管理者への通知メール送信
 *
 * supporter-registration.gs 側に2行だけ追記が必要です。手順は
 * docs/SETTINGS_SETUP.md を参照してください。
 */

const SHEET_SETTINGS = 'settings';

// 事務所の公式アドレス。顧客向けメールの返信先・署名に使う（設定で上書き可）。
const OFFICIAL_EMAIL = '1huji2taka3yutei@3akira.com';

/**
 * 設定項目の定義。ここが唯一の正で、シートも管理画面もこの配列から作られます。
 * 項目を増やすときは、この配列に1行足すだけで管理画面にも出ます。
 *
 *   key     … シートに保存されるキー。変更するとその設定は初期値に戻ります
 *   label   … 管理画面に出る項目名
 *   type    … text / email_list / tel / url / bool / textarea
 *   default … settings シートに何もないときの値
 *   note    … 管理画面の入力欄の下に出る補足
 */
const SETTINGS_DEFINITION = [
  // ---- 通知先（今回の主目的）----
  {
    group: '通知先',
    key: 'notify_reservation_to',
    label: '公演の申し込みが入ったときの通知先',
    type: 'email_list',
    default: '',
    note: '複数指定できます。カンマか改行で区切ってください。空にすると通知しません。'
  },
  {
    group: '通知先',
    key: 'notify_member_to',
    label: 'サポーター登録が完了したときの通知先',
    type: 'email_list',
    default: '',
    note: '複数指定できます。空にすると通知しません。'
  },
  {
    group: '通知先',
    key: 'notify_error_to',
    label: 'システムエラーの通知先',
    type: 'email_list',
    default: '',
    note: 'メール送信の失敗など、動かなくなったときの連絡先。担当者1名で十分です。'
  },
  {
    group: '通知先',
    key: 'notify_logo_to',
    label: 'ロゴ公募に応募があったときの通知先',
    type: 'email_list',
    default: '',
    note: '空にすると「公演の申し込みが入ったときの通知先」に送ります。'
  },
  {
    group: '通知先',
    key: 'notify_enabled',
    label: '通知メールを送る',
    type: 'bool',
    default: 'true',
    note: '一時的に止めたいときはオフにします。オフでも申込者への確認メールは送られます。'
  },

  // ---- 基本情報 ----
  {
    group: '基本情報',
    key: 'org_name',
    label: '事務所名',
    type: 'text',
    default: '三晶プロダクション',
    note: '通知メールの件名に使います。'
  },
  {
    group: '基本情報',
    key: 'contact_email',
    label: 'お問い合わせ先メールアドレス',
    type: 'text',
    default: OFFICIAL_EMAIL,
    note: 'お客様へ送るメールの末尾と返信先に使います。上の通知先とは別のものです。'
  },
  {
    group: '基本情報',
    key: 'contact_phone',
    label: 'お問い合わせ先電話番号',
    type: 'tel',
    default: '',
    note: 'お客様へ送るメールの末尾に載ります。空にすると、その行は出ません。'
  },
  {
    group: '基本情報',
    key: 'site_url',
    label: 'サイトのURL',
    type: 'url',
    default: 'https://hideo-t.github.io/mitsuakira-pro',
    note: 'お客様へのメールと通知メールの末尾に載ります。空にするとコード側の既定値を使います。'
  },
  {
    group: '基本情報',
    key: 'line_url',
    label: 'LINE公式アカウントのURL',
    type: 'url',
    default: '',
    note: 'お客様へ送るメールの末尾に載ります。空にすると、その行は出ません。'
  },

  // ---- 運用 ----
  {
    group: '運用',
    key: 'reservation_note',
    label: '申し込み確認メールに添える一文',
    type: 'textarea',
    default: '',
    note: '公演の申し込み確認メールに、確定リンクの後ろで差し込まれます。当面の注意事項などにどうぞ。空なら何も出ません。'
  }
];

// ===== シートの用意 =====

/**
 * settings シートが無ければ作り、定義にあって行が無いキーを補充します。
 * 既存の値は書き換えません。
 */
function ensureSettingsSheet_() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = ss.getSheetByName(SHEET_SETTINGS);

  if (!sheet) {
    sheet = ss.insertSheet(SHEET_SETTINGS);
    sheet.appendRow(['キー', '値', '項目名', '説明']);
    sheet.getRange(1, 1, 1, 4)
      .setFontWeight('bold')
      .setBackground('#1A2840')
      .setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 200);
    sheet.setColumnWidth(2, 320);
    sheet.setColumnWidth(3, 260);
    sheet.setColumnWidth(4, 420);
  }

  const existing = {};
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (values[i][0]) existing[String(values[i][0])] = true;
  }

  SETTINGS_DEFINITION.forEach(function (def) {
    if (!existing[def.key]) {
      sheet.appendRow([def.key, def.default, def.label, def.note]);
    }
  });

  return sheet;
}

// ===== 読み出し =====

/**
 * 設定をキーと値のオブジェクトで返します。GAS内部から使う用。
 * 定義にあってシートに無いキーは、初期値で埋めて返します。
 */
function getSettingsMap_() {
  const map = {};
  SETTINGS_DEFINITION.forEach(function (def) {
    map[def.key] = def.default;
  });

  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const sheet = ss.getSheetByName(SHEET_SETTINGS);
    if (!sheet) return map;

    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      const key = String(values[i][0] || '').trim();
      if (key) map[key] = String(values[i][1] === null ? '' : values[i][1]).trim();
    }
  } catch (e) {
    console.error('getSettingsMap_ error:', e);
  }

  return map;
}

/**
 * 1件だけ取り出す近道。
 */
function getSetting_(key, fallback) {
  const v = getSettingsMap_()[key];
  return (v === undefined || v === '') ? (fallback === undefined ? '' : fallback) : v;
}

/**
 * 管理画面用。項目の定義と現在値をまとめて返します。
 * doGet から呼ばれ、認証は呼び出し側で済ませてあります。
 */
function getSettingsForAdmin() {
  ensureSettingsSheet_();
  const map = getSettingsMap_();

  return SETTINGS_DEFINITION.map(function (def) {
    return {
      group: def.group,
      key: def.key,
      label: def.label,
      type: def.type,
      note: def.note,
      value: map[def.key] === undefined ? def.default : map[def.key]
    };
  });
}

// ===== 保存 =====

/**
 * 管理画面からの保存。定義にあるキーだけを受け付けます。
 * 未知のキーは黙って捨てます（シートを壊されないように）。
 */
function saveSettings(data) {
  if (!verifyAdmin(data.adminEmail, data.adminPassword)) {
    return { success: false, message: 'Unauthorized' };
  }

  const incoming = data.settings || {};
  const known = {};
  SETTINGS_DEFINITION.forEach(function (def) { known[def.key] = def; });

  // 先に検証。1件でも不正なら何も書きません。
  const errors = [];
  Object.keys(incoming).forEach(function (key) {
    const def = known[key];
    if (!def) return;
    const raw = String(incoming[key] === null ? '' : incoming[key]).trim();
    if (raw === '') return;

    if (def.type === 'email_list') {
      const bad = parseRecipients_(raw).filter(function (a) { return !isValidEmail_(a); });
      if (bad.length) errors.push(def.label + '：メールアドレスの形式が正しくありません（' + bad.join(', ') + '）');
    } else if (def.type === 'url') {
      if (!/^https?:\/\//i.test(raw)) errors.push(def.label + '：http:// または https:// から始めてください');
    } else if (def.type === 'bool') {
      if (raw !== 'true' && raw !== 'false') errors.push(def.label + '：値が不正です');
    }
  });

  if (errors.length) {
    return { success: false, message: errors.join('\n') };
  }

  const sheet = ensureSettingsSheet_();
  const values = sheet.getDataRange().getValues();
  const rowOf = {};
  for (let i = 1; i < values.length; i++) {
    const key = String(values[i][0] || '').trim();
    if (key) rowOf[key] = i + 1;
  }

  let saved = 0;
  Object.keys(incoming).forEach(function (key) {
    const def = known[key];
    if (!def) return;
    const value = String(incoming[key] === null ? '' : incoming[key]).trim();

    if (rowOf[key]) {
      sheet.getRange(rowOf[key], 2).setValue(value);
    } else {
      sheet.appendRow([key, value, def.label, def.note]);
    }
    saved++;
  });

  return { success: true, message: saved + '件の設定を保存しました' };
}

// ===== 送信元・返信先 =====

/**
 * 顧客向けの差出人名・返信先・(使えるなら)送信元アドレス。
 * スクリプト所有者の個人アドレスが表に出ないよう、すべての送信でこれを使う。
 * from は Gmail の「他のアドレスとして送信」に登録・確認済みであることが前提。
 * 送信は sendWithSenderFallback_（Gmail API、だめなら所有者アドレス）が受け持つ。
 */
function officialEmail_() {
  return getSetting_('contact_email', OFFICIAL_EMAIL);
}

function mailSenderOptions_() {
  const address = officialEmail_();
  return {
    name: getSetting_('org_name', '三晶プロダクション'),
    replyTo: address,
    from: address
  };
}

/**
 * 事務所アドレスを差出人にして送る。
 *
 * GmailApp の from は GmailApp.getAliases() に出るアドレスしか受け付けず、
 * Gmail で「他のアドレスとして送信」に確認済みでも「無効な引数」で拒否されることがある。
 * そこで Gmail API（拡張サービス Gmail）で MIME を組み立てて送る。Gmail API は
 * 確認済み（accepted）の送信元なら From に使える。
 * 確認待ち（pending）の送信元を Gmail API に渡すと、エラーにならず差出人が
 * 所有者の名前とアドレス（hideo takahashi）に黙って置き換わる。そのため事前に状態を見て、
 * accepted でなければ GmailApp で「三晶プロダクション」名義のまま所有者アドレスから送る。
 */
function sendWithSenderFallback_(to, subject, body, options) {
  if (options.from && isSendAsAccepted_(options.from)) {
    try {
      sendViaGmailApi_(to, subject, body, options);
      return;
    } catch (e) {
      console.warn('送信元 ' + options.from + ' で送れなかったため、スクリプト所有者のアドレスで送り直します: ' + e);
    }
  }
  const retry = Object.assign({}, options);
  delete retry.from;
  GmailApp.sendEmail(to, subject, body, retry);
}

/**
 * 送信元が Gmail で確認済み（accepted）か。結果は10分キャッシュする
 * （一斉配信で1通ごとに API を叩かないため）。
 */
function isSendAsAccepted_(address) {
  const cache = CacheService.getScriptCache();
  const key = 'sendas_ok_' + address.toLowerCase();
  const cached = cache.get(key);
  if (cached !== null) return cached === '1';

  let ok = false;
  try {
    ok = Gmail.Users.Settings.SendAs.get('me', address).verificationStatus === 'accepted';
  } catch (e) {
    console.warn('送信元 ' + address + ' の確認状態を取得できませんでした: ' + e);
  }
  if (!ok) {
    console.warn('送信元 ' + address + ' が Gmail で未確認のため、スクリプト所有者のアドレスから「' +
      getSetting_('org_name', '三晶プロダクション') + '」名義で送ります');
  }
  cache.put(key, ok ? '1' : '0', 600);
  return ok;
}

function encodeMimeHeader_(text) {
  return '=?UTF-8?B?' + Utilities.base64Encode(String(text), Utilities.Charset.UTF_8) + '?=';
}

function sendViaGmailApi_(to, subject, body, options) {
  const from = options.name
    ? encodeMimeHeader_(options.name) + ' <' + options.from + '>'
    : options.from;
  const headers = [
    'From: ' + from,
    'To: ' + to
  ];
  if (options.cc) headers.push('Cc: ' + options.cc);
  if (options.bcc) headers.push('Bcc: ' + options.bcc);
  if (options.replyTo) headers.push('Reply-To: ' + options.replyTo);
  headers.push(
    'Subject: ' + encodeMimeHeader_(subject),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64'
  );
  // 本文の base64 は 76 文字ごとに改行する（RFC 2045）
  const CRLF = String.fromCharCode(13, 10);
  const encodedBody = Utilities.base64Encode(String(body), Utilities.Charset.UTF_8).replace(/(.{76})/g, "$1" + CRLF);
  const mime = headers.join(CRLF) + CRLF + CRLF + encodedBody;
  Gmail.Users.Messages.send({ raw: Utilities.base64EncodeWebSafe(mime, Utilities.Charset.UTF_8) }, 'me');
}

/**
 * GmailApp.sendEmail の置き換え。差出人名と返信先を必ず付ける。
 */
function sendOfficialMail_(to, subject, body, extra) {
  const options = Object.assign(mailSenderOptions_(), extra || {});
  sendWithSenderFallback_(to, subject, body, options);
}

// ===== 顧客向けメールへの差し込み =====

/**
 * 顧客に届くメールの署名。事務所名・サイト・連絡先を設定から組み立てる。
 * 未設定の項目は行ごと出さないので、空欄のまま運用しても不格好にならない。
 */
function mailSignature_() {
  const s = getSettingsMap_();
  const rule = '─────────────────────────';
  const lines = [rule, s.org_name || '三晶プロダクション'];

  // site_url が未設定のときは、コード側の SITE_URL 定数に落とす
  const url = s.site_url || (typeof SITE_URL !== 'undefined' ? SITE_URL : '');
  if (url) lines.push(url);

  if (s.contact_phone) lines.push('お電話　' + s.contact_phone);
  lines.push('メール　' + (s.contact_email || OFFICIAL_EMAIL));
  if (s.line_url) lines.push('LINE　' + s.line_url);

  lines.push(rule);
  return lines.join('\n');
}

/**
 * 申し込み確認メールに添える一文。未設定なら何も出さない（区切り線も出ない）。
 */
function reservationNoteBlock_() {
  const note = getSetting_('reservation_note', '');
  if (!note) return '';
  return '━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' + note + '\n\n';
}

// ===== 通知メール =====

/**
 * 「a@example.com, b@example.com」も改行区切りも受け付けて配列にします。
 */
function parseRecipients_(raw) {
  if (!raw) return [];
  return String(raw)
    .split(/[,;\n\r]+/)
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return s !== ''; });
}

function isValidEmail_(address) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);
}

/**
 * 設定された宛先に通知を送ります。
 *
 * kind は 'reservation' / 'member' / 'error' のいずれか。
 * 宛先が未設定なら、何もせず false を返します（エラーにはしません）。
 * 通知の失敗が本来の処理を巻き添えにしないよう、例外は外に出しません。
 */
function notifyAdmins_(kind, subject, body) {
  try {
    const settings = getSettingsMap_();

    if (String(settings.notify_enabled) === 'false') return false;

    const keyOf = {
      reservation: 'notify_reservation_to',
      member: 'notify_member_to',
      error: 'notify_error_to',
      logo: 'notify_logo_to'
    };
    const settingKey = keyOf[kind];
    if (!settingKey) return false;

    const recipients = parseRecipients_(settings[settingKey]).filter(isValidEmail_);
    if (!recipients.length) return false;

    const orgName = settings.org_name || '三晶プロダクション';

    // 管理者向け通知も、お客様向けと同じ送信元（事務所アドレス）から出す
    sendWithSenderFallback_(
      recipients.join(','),
      '【' + orgName + '】' + subject,
      body,
      mailSenderOptions_()
    );
    return true;
  } catch (e) {
    console.error('notifyAdmins_ error:', e);
    return false;
  }
}

/**
 * 予約が入ったときの通知。submitReservation から呼ばれます。
 */
function notifyReservation_(info) {
  const lines = [
    '公演の申し込みが入りました。',
    '',
    '受付番号 : ' + (info.reservationId || ''),
    'お名前   : ' + (info.name || ''),
    'メール   : ' + (info.email || ''),
    '公演     : ' + (info.eventTitle || ''),
    '開催日   : ' + (info.eventDate || ''),
    '人数     : ' + (info.partySize || 1) + '名',
    '金額     : ' + (info.price || 0) + '円',
    'サポーター: ' + (info.isMember ? 'はい' : 'いいえ'),
    '',
    '一覧は管理画面の「イベント申込」から確認できます。',
    getSetting_('site_url', '')
  ];
  return notifyAdmins_('reservation', '申し込み：' + (info.eventTitle || '公演'), lines.join('\n'));
}

/**
 * サポーター登録が完了したときの通知。completeRegistration から呼ばれます。
 */
function notifyMemberRegistered_(info) {
  const lines = [
    'サポーター登録が完了しました。',
    '',
    '会員番号 : ' + (info.memberId || ''),
    'お名前   : ' + (info.name || ''),
    'メール   : ' + (info.email || ''),
    '登録日   : ' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'),
    '',
    '一覧は管理画面の「サポーター一覧」から確認できます。',
    getSetting_('site_url', '')
  ];
  return notifyAdmins_('member', 'サポーター登録：' + (info.name || ''), lines.join('\n'));
}

// ===== 動作確認用 =====

/**
 * GASエディタでこの関数を実行すると、設定した通知先に
 * テストメールを1通ずつ送ります。宛先が正しいかの確認に使ってください。
 */
function testNotificationRecipients() {
  ensureSettingsSheet_();
  const settings = getSettingsMap_();
  const result = [];

  [['reservation', '申し込み通知'], ['member', 'サポーター登録通知'], ['error', 'エラー通知']]
    .forEach(function (pair) {
      const kind = pair[0];
      const label = pair[1];
      const sent = notifyAdmins_(
        kind,
        'テスト送信（' + label + '）',
        'これは通知先の確認メールです。このメールが届いていれば、' + label + 'の宛先設定は正しく動いています。'
      );
      result.push(label + '：' + (sent ? '送信しました' : '宛先が未設定、または通知がオフです'));
    });

  const message = result.join('\n');
  console.log(message);
  return message;
}

/**
 * GASエディタで実行すると、GmailApp が送信元として使えるアドレスの一覧をログに出す。
 * 事務所アドレスがここに無いと、from を指定しても「無効な引数」で送れない。
 */
function checkSenderAliases() {
  const sendAs = Gmail.Users.Settings.SendAs.list('me').sendAs || [];
  sendAs.forEach(function (a) {
    console.log('Gmail API 送信元: ' + a.sendAsEmail + '（確認状態: ' + (a.verificationStatus || '本人') + '）');
  });
  const aliases = GmailApp.getAliases();
  const address = officialEmail_();
  console.log('送信元に使えるアドレス: ' + (aliases.length ? aliases.join(', ') : '（なし）'));
  console.log(address + ' は' + (aliases.map(function (a) { return String(a).toLowerCase(); })
    .indexOf(address.toLowerCase()) !== -1 ? '使えます' : '使えません'));
}

/**
 * GASエディタで実行すると、LINE 連携の状態をログに出す。
 *  - トークンが設定され、LINE が受け付けるか（公式アカウント名が取れるか）
 *  - LINE 側の Webhook の送り先が、このプロジェクトの公開URLになっているか
 *  - その送り先に LINE からテスト送信が届くか
 */
function checkLineStatus() {
  if (!LINE_CHANNEL_ACCESS_TOKEN) {
    console.log('NG: スクリプトプロパティに LINE_CHANNEL_ACCESS_TOKEN がありません');
    return;
  }
  const headers = { Authorization: 'Bearer ' + LINE_CHANNEL_ACCESS_TOKEN };
  const get = function (path) {
    const res = UrlFetchApp.fetch('https://api.line.me' + path, { headers: headers, muteHttpExceptions: true });
    return { code: res.getResponseCode(), body: JSON.parse(res.getContentText() || '{}') };
  };

  const info = get('/v2/bot/info');
  if (info.code !== 200) {
    console.log('NG: トークンが LINE に拒否されました（' + info.code + '）: ' + JSON.stringify(info.body));
    return;
  }
  console.log('OK: トークン有効。公式アカウント: ' + info.body.displayName + '（' + info.body.basicId + '）');

  const ep = get('/v2/bot/channel/webhook/endpoint');
  const mine = WEBAPP_URL;
  console.log('LINE 側の Webhook 送り先: ' + ep.body.endpoint + '（利用: ' + (ep.body.active ? 'オン' : 'オフ') + '）');
  console.log('このプロジェクトの公開URL: ' + mine);
  const deploymentOf = function (u) { const m = String(u || '').match(/\/macros\/s\/([^/]+)\//); return m ? m[1] : ''; };
  console.log(deploymentOf(ep.body.endpoint) === deploymentOf(mine)
    ? 'OK: Webhook はこのプロジェクトに届きます'
    : '注意: Webhook は別のURL（旧プロジェクトなど）に届いています');

  const test = UrlFetchApp.fetch('https://api.line.me/v2/bot/channel/webhook/test', {
    method: 'post', contentType: 'application/json', headers: headers,
    payload: JSON.stringify({}), muteHttpExceptions: true
  });
  console.log('Webhook のテスト送信: ' + test.getContentText());
}

/**
 * GASエディタで1回実行すると、LINE の Webhook の送り先をこのプロジェクトの公開URLに切り替える。
 * （LINE Developers の画面で Webhook URL を書き換えるのと同じこと）
 */
function setLineWebhookToThisProject() {
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/channel/webhook/endpoint', {
    method: 'put', contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + LINE_CHANNEL_ACCESS_TOKEN },
    payload: JSON.stringify({ endpoint: WEBAPP_URL }),
    muteHttpExceptions: true
  });
  console.log(res.getResponseCode() === 200
    ? 'OK: LINE の Webhook を ' + WEBAPP_URL + ' に切り替えました'
    : 'NG（' + res.getResponseCode() + '）: ' + res.getContentText());
  checkLineStatus();
}
