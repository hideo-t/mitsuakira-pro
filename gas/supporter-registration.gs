/**
 * 三晶プロダクション 会員・イベント管理システム
 *
 * テーブル構造:
 * - members: サポーター会員マスタ
 * - events: イベントマスタ
 * - reservations: イベント申し込みDB
 * - email_log: メール送信ログ
 */

// ===== 設定 =====
const SPREADSHEET_ID = '1g4YHWYDamiUDf1ko4vyQ_l2-VOWfGgj3Wm1COes52l4';

// メール内の確認リンクに使う公開URL（index.html / admin.html の GAS_URL と同じデプロイ）。
// ScriptApp.getService().getUrl() は Workspace 所有のプロジェクトだと
// /a/3akira.com/… や /dev の URL を返すことがあり、お客様がリンクを開くと
// Google のログインを求められるため、固定で持つ。デプロイを作り直したらここも変える。
const WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbx1zSX6PsyX_s1qTj76bOReCQMVcZvZdj5mbX85PkgtFZIdsh-ZAx3nvGFmCdsq3pi8/exec';
const SITE_URL = 'https://hideo-t.github.io/mitsuakira-pro';
const LINE_URL = 'https://lin.ee/zMR1NuAF';

// LINE Messaging API設定
// Channel Access Token はコードに書かない。Apps Script の
// 「プロジェクトの設定 → スクリプト プロパティ」に LINE_CHANNEL_ACCESS_TOKEN として登録する。
const LINE_CHANNEL_ACCESS_TOKEN =
  PropertiesService.getScriptProperties().getProperty('LINE_CHANNEL_ACCESS_TOKEN') || '';

// シート名
const SHEET_MEMBERS = 'members';
const SHEET_EVENTS = 'events';

// events シートの列数。24: organizer（主催）, 25: contact（問い合わせ先）を末尾に追加した。
const EVENT_COL_COUNT = 26;
// 主催が自社かどうかの判定に使う語。ここに該当しない主催名は「外部主催」として扱い、
// サイト側では申し込みボタンではなく問い合わせ先を出す。
const OWN_ORGANIZER_PATTERN = /三晶|円左衛門|mitsuakira/i;
const SHEET_RESERVATIONS = 'reservations';
const SHEET_EMAIL_LOG = 'email_log';
const SHEET_ADMIN = '管理者マスタ';

// トークン有効期限（24時間）
const TOKEN_EXPIRY_HOURS = 24;

// ===== テスト用関数（権限承認用）=====
// GASエディタでこの関数を実行して、Gmail送信の権限を承認してください
function testEmailSend() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  // email_logシートを作成
  let logSheet = ss.getSheetByName(SHEET_EMAIL_LOG);
  if (!logSheet) {
    logSheet = ss.insertSheet(SHEET_EMAIL_LOG);
    logSheet.appendRow(['log_id', 'to_email', 'to_name', 'subject', 'template', 'related_id', 'status', 'sent_at', 'error_message']);
    logSheet.getRange(1, 1, 1, 9).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    logSheet.setFrozenRows(1);
    console.log('email_logシートを作成しました');
  }

  // 管理者のメールアドレスを取得
  const adminSheet = ss.getSheetByName(SHEET_ADMIN);
  if (!adminSheet) {
    console.log('管理者マスタがありません');
    return;
  }

  const adminData = adminSheet.getDataRange().getValues();
  if (adminData.length < 2) {
    console.log('管理者データがありません');
    return;
  }

  const adminEmail = adminData[1][0]; // 最初の管理者のメールアドレス

  // テストメール送信
  try {
    // お客様に届くメールと同じ差出人名・返信先で送り、見え方を確認できるようにする
    sendOfficialMail_(adminEmail, '【テスト】三晶プロダクション メール送信テスト',
      'これはメール送信機能のテストです。\n\nこのメールが届いていれば、メール送信は正常に動作しています。');
    console.log('テストメールを送信しました: ' + adminEmail);

    // ログに記録
    logSheet.appendRow(['TEST-' + Date.now(), adminEmail, '管理者', 'テストメール', 'test', '', 'sent', new Date(), '']);
  } catch (e) {
    console.error('メール送信エラー: ' + e.toString());
    logSheet.appendRow(['TEST-' + Date.now(), adminEmail, '管理者', 'テストメール', 'test', '', 'error', new Date(), e.toString()]);
  }
}

// ===== テスト環境セットアップ =====
// GASエディタでこの関数を実行して、テストデータを作成します
function setupTestData() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  console.log('テストデータセットアップ開始...');

  // ===== 1. eventsシートのセットアップ =====
  // 注意: カラム順序はsaveEvent/getPublicEventsと一致させる必要がある
  let eventsSheet = ss.getSheetByName(SHEET_EVENTS);
  if (!eventsSheet) {
    eventsSheet = ss.insertSheet(SHEET_EVENTS);
    eventsSheet.appendRow([
      'event_id', 'title', 'description', 'date', 'time_open', 'time_start', 'time_end',
      'venue_name', 'venue_address', 'venue_access', 'capacity', 'reserved_count', 'waitlist_count',
      'price_general', 'price_member', 'price_includes', 'accept_start', 'accept_end',
      'status', 'image_url', 'created_at', 'updated_at', 'program',
      'organizer', 'contact', 'cohost'
    ]);
    eventsSheet.getRange(1, 1, 1, EVENT_COL_COUNT).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    eventsSheet.setFrozenRows(1);
    console.log('eventsシートを作成しました');
  }

  // テストイベントを追加または更新
  const testEventId = 'EV-20260610-01';
  const eventsData = eventsSheet.getDataRange().getValues();
  let eventRowIndex = -1;

  for (let i = 1; i < eventsData.length; i++) {
    if (eventsData[i][0] === testEventId) {
      eventRowIndex = i + 1;
      break;
    }
  }

  // カラム順序: saveEventと同じ（23列目 program / 25列目 contact は未設定のまま残す）
  const testEventData = [
    testEventId,                                // 0: event_id
    '第1回落語【風と曼荼羅】',                      // 1: title
    '三晶プロダクション設立記念の第1回落語会です。',   // 2: description
    '2026-06-10',                               // 3: date
    '13:30',                                    // 4: time_open
    '14:00',                                    // 5: time_start
    '16:00',                                    // 6: time_end
    '白河市民会館 小ホール',                       // 7: venue_name
    '福島県白河市中田7-1',                        // 8: venue_address
    '白河駅から徒歩10分',                         // 9: venue_access
    50,                                         // 10: capacity
    0,                                          // 11: reserved_count
    0,                                          // 12: waitlist_count
    3000,                                       // 13: price_general
    2500,                                       // 14: price_member
    'ドリンク付き',                               // 15: price_includes
    '',                                         // 16: accept_start
    '',                                         // 17: accept_end
    'published',                                // 18: status
    '',                                         // 19: image_url
    new Date(),                                 // 20: created_at
    new Date(),                                 // 21: updated_at
    '',                                         // 22: program
    '三晶プロダクション',                          // 23: organizer（主催）
    ''                                          // 24: contact（問い合わせ先）
  ];

  if (eventRowIndex > 0) {
    // 既存イベントを更新
    eventsSheet.getRange(eventRowIndex, 1, 1, testEventData.length).setValues([testEventData]);
    console.log('テストイベントを更新しました: ' + testEventId);
  } else {
    // 新規追加
    eventsSheet.appendRow(testEventData);
    console.log('テストイベントを追加しました: ' + testEventId);
  }

  // ===== 2. reservationsシートのセットアップ =====
  let resSheet = ss.getSheetByName(SHEET_RESERVATIONS);
  if (!resSheet) {
    resSheet = ss.insertSheet(SHEET_RESERVATIONS);
    resSheet.appendRow([
      'reservation_id', 'event_id', 'member_id', 'name', 'name_kana', 'email',
      'email_verified', 'phone', 'party_size', 'channel', 'status', 'is_member',
      'price_applied', 'wants_to_register', 'verification_token', 'token_expires_at',
      'reserved_at', 'confirmed_at', 'cancelled_at', 'cancel_reason', 'notes'
    ]);
    resSheet.getRange(1, 1, 1, 21).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    resSheet.setFrozenRows(1);
    console.log('reservationsシートを作成しました');
  }
  console.log('reservationsシート: 既存の予約データはそのまま保持');

  // ===== 3. membersシートのセットアップ =====
  let memSheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!memSheet) {
    memSheet = ss.insertSheet(SHEET_MEMBERS);
    memSheet.appendRow([
      'member_id', 'name', 'name_kana', 'email', 'email_verified', 'phone',
      'line_id', 'line_name', 'region', 'referral', 'plan', 'status',
      'event_count', 'last_event_at', 'registered_at', 'verified_at',
      'verification_token', 'token_expires_at', 'notes'
    ]);
    memSheet.getRange(1, 1, 1, 19).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    memSheet.setFrozenRows(1);
    console.log('membersシートを作成しました');
  }
  console.log('membersシート: 既存の会員データはそのまま保持');

  // ===== 4. email_logシートのセットアップ =====
  let logSheet = ss.getSheetByName(SHEET_EMAIL_LOG);
  if (!logSheet) {
    logSheet = ss.insertSheet(SHEET_EMAIL_LOG);
    logSheet.appendRow(['log_id', 'to_email', 'to_name', 'subject', 'template', 'related_id', 'status', 'sent_at', 'error_message']);
    logSheet.getRange(1, 1, 1, 9).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    logSheet.setFrozenRows(1);
    console.log('email_logシートを作成しました');
  }

  // ===== 5. debug_logシートをクリア =====
  let debugSheet = ss.getSheetByName('debug_log');
  if (debugSheet) {
    const lastRow = debugSheet.getLastRow();
    if (lastRow > 1) {
      debugSheet.deleteRows(2, lastRow - 1);
    }
    console.log('debug_logシートをクリアしました');
  }

  console.log('');
  console.log('===== テストデータセットアップ完了 =====');
  console.log('テストイベント: ' + testEventId);
  console.log('  - 定員: 50名');
  console.log('  - 予約数: 0');
  console.log('  - 一般料金: 3000円');
  console.log('  - 会員料金: 2500円');
  console.log('  - ステータス: published');
  console.log('');
  console.log('サイトからイベント申し込みをテストしてください。');
}

// ===== テストデータのリセット =====
// 予約データと会員データをクリアしたい場合に実行
function resetTestData() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  // reservationsシートをクリア（ヘッダー以外）
  const resSheet = ss.getSheetByName(SHEET_RESERVATIONS);
  if (resSheet) {
    const lastRow = resSheet.getLastRow();
    if (lastRow > 1) {
      resSheet.deleteRows(2, lastRow - 1);
      console.log('reservationsシートをクリアしました');
    }
  }

  // membersシートをクリア（ヘッダー以外）
  const memSheet = ss.getSheetByName(SHEET_MEMBERS);
  if (memSheet) {
    const lastRow = memSheet.getLastRow();
    if (lastRow > 1) {
      memSheet.deleteRows(2, lastRow - 1);
      console.log('membersシートをクリアしました');
    }
  }

  // email_logシートをクリア（ヘッダー以外）
  const logSheet = ss.getSheetByName(SHEET_EMAIL_LOG);
  if (logSheet) {
    const lastRow = logSheet.getLastRow();
    if (lastRow > 1) {
      logSheet.deleteRows(2, lastRow - 1);
      console.log('email_logシートをクリアしました');
    }
  }

  // イベントの予約数をリセット
  const eventsSheet = ss.getSheetByName(SHEET_EVENTS);
  if (eventsSheet) {
    const data = eventsSheet.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      eventsSheet.getRange(i + 1, 12).setValue(0); // reserved_count列
    }
    console.log('イベントの予約数をリセットしました');
  }

  // debug_logシートをクリア
  const debugSheet = ss.getSheetByName('debug_log');
  if (debugSheet) {
    const lastRow = debugSheet.getLastRow();
    if (lastRow > 1) {
      debugSheet.deleteRows(2, lastRow - 1);
      console.log('debug_logシートをクリアしました');
    }
  }

  console.log('');
  console.log('===== テストデータリセット完了 =====');
}

// ===== POSTリクエスト処理 =====
function doPost(e) {
  // 最初にデバッグログを書き込む（エラーも記録）
  let debugSheet = null;
  let ss = null;

  try {
    ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    debugSheet = ss.getSheetByName('debug_log');
    if (!debugSheet) {
      debugSheet = ss.insertSheet('debug_log');
      debugSheet.appendRow(['timestamp', 'type', 'message']);
    }
    debugSheet.appendRow([new Date(), 'doPost_start', 'doPost called successfully']);
  } catch (debugError) {
    // スプレッドシートへのアクセスエラーをログに記録
    // Logger.logに出力（GASエディタの「実行ログ」で確認可能）
    Logger.log('Debug sheet error: ' + debugError.toString());
    // 続行可能な場合は続行
  }

  // postDataの確認
  if (!e || !e.postData) {
    if (debugSheet) {
      debugSheet.appendRow([new Date(), 'error', 'e or e.postData is null/undefined']);
    }
    Logger.log('doPost: e or e.postData is null');
    return ContentService.createTextOutput(JSON.stringify({success: false, message: 'No postData'}))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (debugSheet) {
    try {
      debugSheet.appendRow([new Date(), 'postData', e.postData.contents ? e.postData.contents.substring(0, 500) : 'empty']);
    } catch (logErr) {
      // ログエラーは無視
    }
  }

  try {
    const data = JSON.parse(e.postData.contents);
    let result;

    // LINE Webhook イベント処理
    if (data.events && Array.isArray(data.events)) {
      if (debugSheet) {
        try { debugSheet.appendRow([new Date(), 'LINE_webhook', 'events: ' + data.events.length]); } catch (e) {}
      }
      return handleLineWebhook(data.events);
    }

    // アクションをログに記録
    if (debugSheet) {
      try {
        debugSheet.appendRow([new Date(), 'action', data.action]);
      } catch (logErr) {}
    }

    switch (data.action) {
      // イベント申し込み
      case 'submitReservation':
        if (debugSheet) {
          try { debugSheet.appendRow([new Date(), 'submitReservation', JSON.stringify(data).substring(0, 500)]); } catch (e) {}
        }
        result = submitReservation(data);
        if (debugSheet) {
          try { debugSheet.appendRow([new Date(), 'submitReservation_result', JSON.stringify(result).substring(0, 500)]); } catch (e) {}
        }
        break;

      // サポーター登録（新規）
      case 'submitMemberRegistration':
        result = submitMemberRegistration(data);
        break;

      // サポーター登録 Step1: メール認証送信
      case 'sendVerification':
        result = sendVerificationEmail(data);
        break;

      // サポーター登録 Step3: 詳細情報登録完了
      case 'completeRegistration':
        result = completeRegistration(data);
        break;

      // 管理者ログイン
      case 'adminLogin':
        result = adminLogin(data.email, data.password);
        break;

      // イベント保存（管理者用）
      case 'saveEvent':
        result = saveEvent(data);
        break;

      // イベント削除（管理者用）
      case 'deleteEvent':
        result = deleteEvent(data);
        break;

      // 基本情報・通知先の保存（管理者用）※ settings_addition.gs
      case 'saveSettings':
        result = saveSettings(data);
        break;

      // イベント告知 一斉配信（管理者用）※ broadcast_addition.gs
      case 'broadcast':
        result = broadcastAnnouncement(data);
        break;

      // ロゴデザイン公募の応募 ※ logo_contest.gs
      case 'submitLogoEntry':
        result = submitLogoEntry(data);
        break;

      default:
        throw new Error('Invalid action: ' + data.action);
    }

    // 成功結果をログに記録
    if (debugSheet) {
      try { debugSheet.appendRow([new Date(), 'result_success', JSON.stringify(result).substring(0, 300)]); } catch (e) {}
    }

    return ContentService
      .createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    // エラーをdebug_logに記録
    if (debugSheet) {
      try { debugSheet.appendRow([new Date(), 'ERROR', error.toString() + ' | Stack: ' + (error.stack || 'no stack')]); } catch (e) {}
    }
    Logger.log('doPost error: ' + error.toString());
    return ContentService
      .createTextOutput(JSON.stringify({ success: false, message: error.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

// ===== LINE Webhook 処理 =====
function handleLineWebhook(events) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let debugSheet = ss.getSheetByName('debug_log');

  for (const event of events) {
    try {
      if (debugSheet) {
        debugSheet.appendRow([new Date(), 'LINE_event', event.type + ' from ' + (event.source?.userId || 'unknown')]);
      }

      switch (event.type) {
        case 'follow':
          // 友だち追加
          handleLineFollow(event);
          break;
        case 'unfollow':
          // ブロック/友だち解除
          handleLineUnfollow(event);
          break;
        case 'message':
          // メッセージ受信（将来の拡張用）
          if (debugSheet) {
            debugSheet.appendRow([new Date(), 'LINE_message', JSON.stringify(event.message).substring(0, 200)]);
          }
          break;
      }
    } catch (err) {
      if (debugSheet) {
        debugSheet.appendRow([new Date(), 'LINE_error', err.toString()]);
      }
    }
  }

  // LINEには200 OKを返す
  return ContentService.createTextOutput('OK').setMimeType(ContentService.MimeType.TEXT);
}

// LINE友だち追加処理
function handleLineFollow(event) {
  const userId = event.source?.userId;
  if (!userId) return;

  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let memSheet = ss.getSheetByName(SHEET_MEMBERS);

  // membersシートがなければ作成
  if (!memSheet) {
    memSheet = ss.insertSheet(SHEET_MEMBERS);
    memSheet.appendRow([
      'member_id', 'name', 'name_kana', 'email', 'email_verified', 'phone',
      'line_id', 'line_name', 'region', 'referral', 'plan', 'status',
      'event_count', 'last_event_at', 'registered_at', 'verified_at',
      'verification_token', 'token_expires_at', 'notes'
    ]);
    memSheet.getRange(1, 1, 1, 19).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    memSheet.setFrozenRows(1);
  }

  // 既存のLINE IDチェック
  const existingData = memSheet.getDataRange().getValues();
  for (let i = 1; i < existingData.length; i++) {
    if (existingData[i][6] === userId) {
      // 既に登録済み - ステータスをactiveに戻す（再フォローの場合）
      memSheet.getRange(i + 1, 12).setValue('active');
      return;
    }
  }

  // LINEプロフィール取得
  let lineName = '';
  try {
    const profile = getLineProfile(userId);
    lineName = profile.displayName || '';
  } catch (e) {
    // プロフィール取得失敗は無視
  }

  // 新規メンバー登録
  const memberId = generateMemberId(memSheet);
  const now = new Date();

  memSheet.appendRow([
    memberId,
    lineName || 'LINE会員',
    '',           // name_kana
    '',           // email
    false,        // email_verified
    '',           // phone
    userId,       // line_id
    lineName,     // line_name
    '',           // region
    'LINE',       // referral
    'free',       // plan
    'active',     // status (LINE登録は即active)
    0,            // event_count
    '',           // last_event_at
    now,          // registered_at
    now,          // verified_at (LINE認証済み)
    '',           // verification_token
    '',           // token_expires_at
    'LINE友だち追加による自動登録'
  ]);

  // debug_logに記録
  const debugSheet = ss.getSheetByName('debug_log');
  if (debugSheet) {
    debugSheet.appendRow([new Date(), 'LINE_follow_registered', memberId + ' / ' + lineName]);
  }
}

// LINE友だち解除処理
function handleLineUnfollow(event) {
  const userId = event.source?.userId;
  if (!userId) return;

  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const memSheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!memSheet) return;

  // LINE IDで検索してステータスを更新
  const data = memSheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][6] === userId) {
      memSheet.getRange(i + 1, 12).setValue('inactive'); // status
      memSheet.getRange(i + 1, 19).setValue(data[i][18] + '\n' + new Date().toISOString() + ' LINE友だち解除'); // notes
      break;
    }
  }
}

// LINEプロフィール取得
function getLineProfile(userId) {
  if (!LINE_CHANNEL_ACCESS_TOKEN || LINE_CHANNEL_ACCESS_TOKEN === 'YOUR_LINE_CHANNEL_ACCESS_TOKEN') {
    throw new Error('LINE Channel Access Token not configured');
  }

  const url = 'https://api.line.me/v2/bot/profile/' + userId;
  const options = {
    method: 'get',
    headers: {
      'Authorization': 'Bearer ' + LINE_CHANNEL_ACCESS_TOKEN
    },
    muteHttpExceptions: true
  };

  const response = UrlFetchApp.fetch(url, options);
  if (response.getResponseCode() !== 200) {
    throw new Error('Failed to get LINE profile: ' + response.getContentText());
  }

  return JSON.parse(response.getContentText());
}

// ===== GETリクエスト処理 =====
function doGet(e) {
  const action = e.parameter.action;
  const token = e.parameter.token;

  // テスト用ping（デプロイ確認用）
  // ブラウザで GAS_URL?action=ping にアクセスして動作確認
  if (action === 'ping') {
    // debug_logシートにも記録
    try {
      const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
      let debugSheet = ss.getSheetByName('debug_log');
      if (!debugSheet) {
        debugSheet = ss.insertSheet('debug_log');
        debugSheet.appendRow(['timestamp', 'type', 'message']);
      }
      debugSheet.appendRow([new Date(), 'ping', 'ping received via GET']);
    } catch (err) {
      // エラーは無視
    }
    return ContentService
      .createTextOutput(JSON.stringify({ success: true, message: 'pong', timestamp: new Date().toISOString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // メール確認（予約）
  if (action === 'confirmReservation' && token) {
    return confirmReservation(token);
  }

  // メール確認（会員登録）
  if (action === 'confirmMember' && token) {
    return confirmMember(token);
  }

  // サポーター登録 Step2：メール認証リンク（検証→email_verified→詳細フォームへ転送）
  if (action === 'verifyEmail' && token) {
    return verifyEmail(token, e.parameter.email);
  }

  // 公開イベント一覧取得
  if (action === 'getPublicEvents') {
    const events = getPublicEvents();
    return ContentService
      .createTextOutput(JSON.stringify({ success: true, events: events }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 過去公演一覧取得（サイトの「これまでの公演」タブ用）
  if (action === 'getPastEvents') {
    const events = getPastEvents();
    return ContentService
      .createTextOutput(JSON.stringify({ success: true, events: events }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 管理者用：全イベント取得
  if (action === 'getEvents') {
    const email = e.parameter.email;
    const password = e.parameter.password;
    if (!verifyAdmin(email, password)) {
      return ContentService
        .createTextOutput(JSON.stringify({ success: false, message: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    const events = getAllEvents();
    return ContentService
      .createTextOutput(JSON.stringify({ success: true, events: events }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 管理者用：予約一覧取得
  if (action === 'getReservations') {
    const email = e.parameter.email;
    const password = e.parameter.password;
    if (!verifyAdmin(email, password)) {
      return ContentService
        .createTextOutput(JSON.stringify({ success: false, message: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    const eventId = e.parameter.eventId;
    const reservations = getReservations(eventId);
    return ContentService
      .createTextOutput(JSON.stringify({ success: true, reservations: reservations }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 管理者用：会員一覧取得
  if (action === 'getMembers') {
    const email = e.parameter.email;
    const password = e.parameter.password;
    if (!verifyAdmin(email, password)) {
      return ContentService
        .createTextOutput(JSON.stringify({ success: false, message: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    const members = getMembers();
    return ContentService
      .createTextOutput(JSON.stringify({ success: true, members: members }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 管理者用：ロゴ公募の応募一覧 ※ logo_contest.gs
  if (action === 'getLogoEntries') {
    if (!verifyAdmin(e.parameter.email, e.parameter.password)) {
      return ContentService
        .createTextOutput(JSON.stringify({ success: false, message: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    return ContentService
      .createTextOutput(JSON.stringify({ success: true, entries: getLogoEntries() }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 管理者用：基本情報・通知先の取得 ※ settings_addition.gs
  if (action === 'getSettings') {
    const email = e.parameter.email;
    const password = e.parameter.password;
    if (!verifyAdmin(email, password)) {
      return ContentService
        .createTextOutput(JSON.stringify({ success: false, message: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    return ContentService
      .createTextOutput(JSON.stringify({ success: true, settings: getSettingsForAdmin() }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 会員ID検証
  if (action === 'verifyMemberId') {
    const memberId = e.parameter.memberId;
    const memberEmail = e.parameter.memberEmail;
    const result = verifyMemberId(memberId, memberEmail);
    return ContentService
      .createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService
    .createTextOutput(JSON.stringify({ status: 'ok', message: 'Mitsuakira Pro API v2' }))
    .setMimeType(ContentService.MimeType.JSON);
}

// ===== イベント申し込み処理 =====
function submitReservation(data) {
  console.log('submitReservation called with:', JSON.stringify(data));

  // 案内のみのイベントは、予約シートや通知に触れる前に受付を止める。
  const inquiryEvent = getEventById(data.eventId);
  if (inquiryEvent && inquiryEvent.status === 'inquiry') {
    return { success: false, message: '当サイトではお申し込みを承っておりません。掲載の問い合わせ先へご連絡ください。' };
  }

  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  // 予約シートを取得または作成
  let resSheet = ss.getSheetByName(SHEET_RESERVATIONS);
  if (!resSheet) {
    resSheet = ss.insertSheet(SHEET_RESERVATIONS);
    resSheet.appendRow([
      'reservation_id', 'event_id', 'member_id', 'name', 'name_kana', 'email',
      'email_verified', 'phone', 'party_size', 'channel', 'status', 'is_member',
      'price_applied', 'wants_to_register', 'verification_token', 'token_expires_at',
      'reserved_at', 'confirmed_at', 'cancelled_at', 'cancel_reason', 'notes'
    ]);
    resSheet.getRange(1, 1, 1, 21).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    resSheet.setFrozenRows(1);
  }
  console.log('resSheet ready');

  // イベント情報を取得
  console.log('Getting event info for:', data.eventId);
  const eventInfo = getEventById(data.eventId);
  console.log('eventInfo:', JSON.stringify(eventInfo));
  if (!eventInfo) {
    console.log('Event not found');
    return { success: false, message: 'Event not found: ' + data.eventId };
  }

  // 残席チェック。定員が空欄・0 のイベントは公開サイトと同じく「定員なし」として扱う。
  const capacity = parseInt(eventInfo.capacity, 10) || 0;
  if (capacity > 0) {
    const remainingSeats = capacity - (parseInt(eventInfo.reserved_count, 10) || 0);
    if ((parseInt(data.partySize, 10) || 1) > remainingSeats) {
      return { success: false, message: remainingSeats <= 0
        ? '申し訳ございません。満席のため受付を終了しました。'
        : '申し訳ございません。ご希望の人数分のお席をご用意できません。人数を減らすか、主催者へお問い合わせください。' };
    }
  }

  // 会員ID検証（入力された場合）
  let isMember = false;
  let memberId = null;
  let priceApplied = eventInfo.price_general;

  if (data.memberId && data.memberId.trim()) {
    const memberCheck = verifyMemberId(data.memberId.trim(), data.email);
    if (memberCheck.valid) {
      isMember = true;
      memberId = data.memberId.trim();
      priceApplied = eventInfo.price_member || eventInfo.price_general;
    }
  }

  // 予約IDを生成
  const now = new Date();
  const dateStr = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyyMMdd');
  const reservationId = generateReservationId(resSheet, dateStr);

  // トークン生成
  const token = generateToken();
  const tokenExpiry = new Date(now.getTime() + TOKEN_EXPIRY_HOURS * 60 * 60 * 1000);

  // 予約を仮登録
  resSheet.appendRow([
    reservationId,
    data.eventId,
    memberId,
    data.name,
    data.nameKana || '',
    data.email,
    false, // email_verified
    data.phone,
    data.partySize,
    data.channel || 'web',
    'pending', // status
    isMember,
    priceApplied,
    data.wantsToRegister || false,
    token,
    tokenExpiry,
    now,
    '', // confirmed_at
    '', // cancelled_at
    '', // cancel_reason
    '' // notes
  ]);

  // 会員登録も希望する場合、membersにも仮登録
  if (data.wantsToRegister && !isMember) {
    try {
      registerPendingMember({
        name: data.name,
        nameKana: data.nameKana,
        email: data.email,
        phone: data.phone,
        token: token,
        tokenExpiry: tokenExpiry
      });
    } catch (e) {
      console.error('registerPendingMember error:', e);
    }
  }

  // 確認メールを送信
  try {
    const priceNum = parseInt(priceApplied) || 0;
    const partySizeNum = parseInt(data.partySize) || 1;

    sendReservationConfirmationEmail({
      reservationId: reservationId,
      name: data.name,
      email: data.email,
      eventTitle: eventInfo.title,
      eventDate: eventInfo.date,
      eventTime: eventInfo.time_start || '',
      venueName: eventInfo.venue_name || '',
      partySize: partySizeNum,
      price: priceNum * partySizeNum,
      isMember: isMember,
      wantsToRegister: data.wantsToRegister,
      token: token,
      language: data.language || 'ja'
    });

    // メール送信ログ
    logEmail(data.email, data.name, '【三晶プロダクション】お申し込み確認', 'reservation_confirm', reservationId, 'sent');
  } catch (e) {
    console.error('Email send error:', e);
    logEmail(data.email, data.name, '【三晶プロダクション】お申し込み確認', 'reservation_confirm', reservationId, 'error: ' + e.toString());
  }

  // 管理者への通知。宛先は settings シートで設定する。
  // 通知が失敗しても申し込み自体は成立させるため、notifyReservation_ 内で例外を握りつぶしている。
  notifyReservation_({
    reservationId: reservationId,
    name: data.name,
    email: data.email,
    eventTitle: eventInfo.title,
    eventDate: eventInfo.date,
    partySize: parseInt(data.partySize) || 1,
    price: (parseInt(priceApplied) || 0) * (parseInt(data.partySize) || 1),
    isMember: isMember
  });

  return {
    success: true,
    reservationId: reservationId,
    message: 'Reservation submitted. Please check your email to confirm.',
    isMember: isMember,
    priceApplied: priceApplied
  };
}

// ===== 予約確認（メールリンククリック） =====
function confirmReservation(token) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const resSheet = ss.getSheetByName(SHEET_RESERVATIONS);

  if (!resSheet) {
    return createErrorPage('予約データが見つかりません。');
  }

  const data = resSheet.getDataRange().getValues();
  const now = new Date();

  for (let i = 1; i < data.length; i++) {
    if (data[i][14] === token) { // verification_token
      const tokenExpiry = new Date(data[i][15]);
      const status = data[i][10];
      const email = data[i][5];
      const reservationId = data[i][0];
      const eventId = data[i][1];
      const partySize = data[i][8];
      const wantsToRegister = data[i][13];

      if (status === 'confirmed') {
        return createSuccessPage('既に予約が確定しています。', reservationId);
      }

      if (now > tokenExpiry) {
        return createErrorPage('確認リンクの有効期限が切れています。再度お申し込みください。');
      }

      // 予約を確定
      const row = i + 1;
      resSheet.getRange(row, 7).setValue(true); // email_verified
      resSheet.getRange(row, 11).setValue('confirmed'); // status
      resSheet.getRange(row, 18).setValue(now); // confirmed_at

      // イベントの予約数を更新
      updateEventReservedCount(eventId, partySize);

      // 会員登録も希望している場合、会員も確定
      if (wantsToRegister) {
        confirmMemberByEmail(email);
      }

      // 予約確定メールを送信
      const eventInfo = getEventById(eventId);
      sendReservationConfirmedEmail({
        reservationId: reservationId,
        name: data[i][3],
        email: email,
        eventTitle: eventInfo.title,
        eventDate: eventInfo.date,
        eventTime: eventInfo.time_start,
        venueName: eventInfo.venue_name,
        venueAddress: eventInfo.venue_address,
        partySize: partySize,
        price: data[i][12] * partySize
      });

      return createSuccessPage('ご予約が確定しました！確認メールをお送りしました。', reservationId);
    }
  }

  return createErrorPage('無効な確認リンクです。');
}

// ===== サポーター登録処理 =====
function submitMemberRegistration(data) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  // 会員シートを取得または作成
  let memSheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!memSheet) {
    memSheet = ss.insertSheet(SHEET_MEMBERS);
    memSheet.appendRow([
      'member_id', 'name', 'name_kana', 'email', 'email_verified', 'phone',
      'line_id', 'line_name', 'region', 'referral', 'plan', 'status',
      'event_count', 'last_event_at', 'registered_at', 'verified_at',
      'verification_token', 'token_expires_at', 'notes'
    ]);
    memSheet.getRange(1, 1, 1, 19).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    memSheet.setFrozenRows(1);
  }

  // メールアドレスの重複チェック
  const existingData = memSheet.getDataRange().getValues();
  for (let i = 1; i < existingData.length; i++) {
    if (existingData[i][3] === data.email) {
      const status = existingData[i][11];
      if (status === 'active') {
        return { success: false, message: 'このメールアドレスは既に登録されています。' };
      }
      if (status === 'pending') {
        // 仮登録中 - トークンを再生成して再送信
        const token = generateToken();
        const tokenExpiry = new Date(Date.now() + TOKEN_EXPIRY_HOURS * 60 * 60 * 1000);
        const row = i + 1;
        memSheet.getRange(row, 17).setValue(token);
        memSheet.getRange(row, 18).setValue(tokenExpiry);

        sendMemberConfirmationEmail({
          name: data.name,
          email: data.email,
          token: token,
          language: data.language || 'ja'
        });

        return { success: true, message: 'Confirmation email resent' };
      }
    }
  }

  // 会員IDを生成
  const memberId = generateMemberId(memSheet);
  const now = new Date();
  const token = generateToken();
  const tokenExpiry = new Date(now.getTime() + TOKEN_EXPIRY_HOURS * 60 * 60 * 1000);

  // 仮登録
  memSheet.appendRow([
    memberId,
    data.name,
    data.nameKana || '',
    data.email,
    false, // email_verified
    data.phone || '',
    '', // line_id
    '', // line_name
    data.region || '',
    data.referral || '',
    data.plan || 'free',
    'pending', // status
    0, // event_count
    '', // last_event_at
    now, // registered_at
    '', // verified_at
    token,
    tokenExpiry,
    '' // notes
  ]);

  // 確認メールを送信
  sendMemberConfirmationEmail({
    memberId: memberId,
    name: data.name,
    email: data.email,
    token: token,
    language: data.language || 'ja'
  });

  logEmail(data.email, data.name, '【三晶プロダクション】サポーター登録確認', 'member_confirm', memberId, 'sent');

  return {
    success: true,
    memberId: memberId,
    message: 'Registration submitted. Please check your email to confirm.'
  };
}

// ===== 会員確認（メールリンククリック） =====
function confirmMember(token) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const memSheet = ss.getSheetByName(SHEET_MEMBERS);

  if (!memSheet) {
    return createErrorPage('会員データが見つかりません。');
  }

  const data = memSheet.getDataRange().getValues();
  const now = new Date();

  for (let i = 1; i < data.length; i++) {
    if (data[i][16] === token) { // verification_token
      const tokenExpiry = new Date(data[i][17]);
      const status = data[i][11];
      const memberId = data[i][0];

      if (status === 'active') {
        return createSuccessPage('既にサポーター登録が完了しています。', memberId);
      }

      if (now > tokenExpiry) {
        return createErrorPage('確認リンクの有効期限が切れています。再度登録してください。');
      }

      // 会員を確定
      const row = i + 1;
      memSheet.getRange(row, 5).setValue(true); // email_verified
      memSheet.getRange(row, 12).setValue('active'); // status
      memSheet.getRange(row, 16).setValue(now); // verified_at

      // 登録完了メールを送信
      sendMemberWelcomeEmail({
        memberId: memberId,
        name: data[i][1],
        email: data[i][3]
      });

      return createMemberSuccessPage(memberId, data[i][1]);
    }
  }

  return createErrorPage('無効な確認リンクです。');
}

// ===== サポーター登録 Step2: メールリンク → サーバーで検証してから詳細フォームへ =====
// メール内のリンクはこの関数を叩く。トークンを検証し、有効なら email_verified を立て、
// サイトの詳細入力フォーム(Step3)へ転送する。無効・期限切れはその場でエラーページを出す。
// （旧実装はサイトに ?verified=true を渡すだけで、クリックしてもサーバー側では何も
//  検証されていなかった。ここで一度サーバーを通すことで期限切れ等をその場で弾ける。）
function verifyEmail(token, email) {
  if (!token) return createErrorPage('確認リンクが不正です。');

  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const memSheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!memSheet) return createErrorPage('会員データが見つかりません。');

  const data = memSheet.getDataRange().getValues();
  const now = new Date();
  const want = String(token).trim();

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][16] || '').trim() !== want) continue; // verification_token

    const status = data[i][11];
    const rowEmail = data[i][3];
    const tokenExpiry = new Date(data[i][17]);

    if (status === 'active') {
      return createSuccessPage('メール認証は既に完了しています。', data[i][0]);
    }
    if (now > tokenExpiry) {
      return createErrorPage('確認リンクの有効期限が切れています。お手数ですが、もう一度メールアドレスの登録からやり直してください。');
    }

    // メール認証済みフラグを立てる（本登録＝Step3送信までは status は pending のまま）
    memSheet.getRange(i + 1, 5).setValue(true); // email_verified

    // サイトの詳細入力フォーム(Step3)へ転送
    const target = `${SITE_URL}?verified=true&token=${encodeURIComponent(token)}&email=${encodeURIComponent(rowEmail)}#supporter`;
    return HtmlService.createHtmlOutput(
      '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<meta http-equiv="refresh" content="0;url=' + target + '">' +
      '<title>メール認証完了</title></head>' +
      '<body style="font-family:sans-serif;text-align:center;padding:40px;color:#3a3226;">' +
      '<p>メール認証が完了しました。登録ページへ移動します…</p>' +
      '<p><a href="' + target + '">自動で移動しない場合はこちら</a></p>' +
      '<script>location.replace(' + JSON.stringify(target) + ');</script>' +
      '</body></html>'
    );
  }

  return createErrorPage('無効な確認リンクです。お手数ですが、もう一度登録をやり直してください。');
}

// ===== 仮会員登録（イベント申込時） =====
function registerPendingMember(data) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let memSheet = ss.getSheetByName(SHEET_MEMBERS);

  if (!memSheet) {
    memSheet = ss.insertSheet(SHEET_MEMBERS);
    memSheet.appendRow([
      'member_id', 'name', 'name_kana', 'email', 'email_verified', 'phone',
      'line_id', 'line_name', 'region', 'referral', 'plan', 'status',
      'event_count', 'last_event_at', 'registered_at', 'verified_at',
      'verification_token', 'token_expires_at', 'notes'
    ]);
    memSheet.getRange(1, 1, 1, 19).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    memSheet.setFrozenRows(1);
  }

  // 既存チェック
  const existingData = memSheet.getDataRange().getValues();
  for (let i = 1; i < existingData.length; i++) {
    if (existingData[i][3] === data.email) {
      return; // 既に存在する場合はスキップ
    }
  }

  const memberId = generateMemberId(memSheet);
  const now = new Date();

  memSheet.appendRow([
    memberId,
    data.name,
    data.nameKana || '',
    data.email,
    false, // email_verified
    data.phone || '',
    '', '', '', '',
    'free',
    'pending',
    0, '',
    now, '',
    data.token,
    data.tokenExpiry,
    'イベント申込時に同時登録'
  ]);
}

// ===== メールで会員を確定 =====
function confirmMemberByEmail(email) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const memSheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!memSheet) return;

  const data = memSheet.getDataRange().getValues();
  const now = new Date();

  for (let i = 1; i < data.length; i++) {
    if (data[i][3] === email && data[i][11] === 'pending') {
      const row = i + 1;
      const memberId = data[i][0];
      const memberName = data[i][1] || '会員';

      memSheet.getRange(row, 5).setValue(true); // email_verified
      memSheet.getRange(row, 12).setValue('active'); // status
      memSheet.getRange(row, 16).setValue(now); // verified_at

      // 会員登録完了メールを送信
      try {
        sendMemberWelcomeEmail({
          memberId: memberId,
          name: memberName,
          email: email
        });
      } catch (e) {
        console.error('confirmMemberByEmail sendMemberWelcomeEmail error:', e);
      }
      break;
    }
  }
}

// ===== サポーター登録 Step1: 認証メール送信 =====
function sendVerificationEmail(data) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  // 仮会員シートを取得または作成
  let memSheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!memSheet) {
    memSheet = ss.insertSheet(SHEET_MEMBERS);
    memSheet.appendRow([
      'member_id', 'name', 'name_kana', 'email', 'email_verified', 'phone',
      'line_id', 'line_name', 'region', 'referral', 'plan', 'status',
      'event_count', 'last_event_at', 'registered_at', 'verified_at',
      'verification_token', 'token_expires_at', 'notes'
    ]);
    memSheet.getRange(1, 1, 1, 19).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    memSheet.setFrozenRows(1);
  }

  const now = new Date();
  const token = generateToken();
  const tokenExpiry = new Date(now.getTime() + TOKEN_EXPIRY_HOURS * 60 * 60 * 1000);

  // 既存メールアドレスチェック
  const existingData = memSheet.getDataRange().getValues();
  for (let i = 1; i < existingData.length; i++) {
    if (existingData[i][3] === data.email) {
      const status = existingData[i][11];
      if (status === 'active') {
        return { success: false, message: 'このメールアドレスは既に登録されています。' };
      }
      if (status === 'pending') {
        // トークンを更新して再送信
        const row = i + 1;
        memSheet.getRange(row, 17).setValue(token);
        memSheet.getRange(row, 18).setValue(tokenExpiry);

        // 確認メール（詳細登録ページへのリンク）を送信
        sendStep2VerificationEmail({
          email: data.email,
          token: token,
          language: data.language || 'ja'
        });

        return { success: true, message: 'Verification email resent' };
      }
    }
  }

  // 新規仮登録（メールアドレスのみ）
  const memberId = generateMemberId(memSheet);
  memSheet.appendRow([
    memberId,
    '', // name - 後で入力
    '', // name_kana
    data.email,
    false, // email_verified
    '', // phone
    '', '', '', '',
    'free',
    'pending',
    0, '',
    now, '',
    token,
    tokenExpiry,
    'Step1: メール認証待ち'
  ]);

  // 確認メールを送信
  sendStep2VerificationEmail({
    email: data.email,
    token: token,
    language: data.language || 'ja'
  });

  return { success: true, message: 'Verification email sent' };
}

// ===== Step2確認メール送信 =====
function sendStep2VerificationEmail(info) {
  // サーバー(verifyEmail)を経由させる。ここでトークン検証→email_verified→Step3フォームへ転送。
  const gasUrl = WEBAPP_URL;
  const verifyUrl = `${gasUrl}?action=verifyEmail&token=${encodeURIComponent(info.token)}&email=${encodeURIComponent(info.email)}`;

  const subject = '【三晶プロダクション】メール認証のお願い';

  const body = `
三晶プロダクション サポーター登録

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
■ メール認証
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

以下のリンクをクリックして、登録を続けてください。
（24時間以内にクリックしないと無効になります）

▼ 登録を続ける
${verifyUrl}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━

※このメールに心当たりがない場合は、このメールを破棄してください。

${mailSignature_()}
`;

  sendOfficialMail_(info.email, subject, body);
}

// ===== サポーター登録 Step3: 詳細情報登録完了 =====
function completeRegistration(data) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const memSheet = ss.getSheetByName(SHEET_MEMBERS);

  if (!memSheet) {
    return { success: false, message: 'Member sheet not found' };
  }

  const sheetData = memSheet.getDataRange().getValues();
  const now = new Date();

  for (let i = 1; i < sheetData.length; i++) {
    if (sheetData[i][3] === data.email && sheetData[i][16] === data.token) {
      const tokenExpiry = new Date(sheetData[i][17]);
      const status = sheetData[i][11];
      const memberId = sheetData[i][0];

      if (status === 'active') {
        return { success: false, message: 'Already registered' };
      }

      if (now > tokenExpiry) {
        return { success: false, message: 'Token expired' };
      }

      // 詳細情報を更新して登録完了
      const row = i + 1;
      memSheet.getRange(row, 2).setValue(data.name); // name
      memSheet.getRange(row, 5).setValue(true); // email_verified
      memSheet.getRange(row, 6).setValue(data.phone || ''); // phone
      memSheet.getRange(row, 11).setValue(data.supportType || 'free'); // plan
      memSheet.getRange(row, 12).setValue('active'); // status
      memSheet.getRange(row, 16).setValue(now); // verified_at
      memSheet.getRange(row, 19).setValue(data.message || ''); // notes

      // 登録完了メールを送信
      try {
        sendMemberWelcomeEmail({
          memberId: memberId,
          name: data.name || '会員',
          email: data.email
        });
      } catch (e) {
        console.error('completeRegistration sendMemberWelcomeEmail error:', e);
      }

      // 管理者への通知。宛先は settings シートで設定する。
      notifyMemberRegistered_({
        memberId: memberId,
        name: data.name || '会員',
        email: data.email
      });

      return { success: true, memberId: memberId, message: 'Registration complete' };
    }
  }

  return { success: false, message: 'Invalid token or email' };
}

// ===== イベント関連 =====
// 既存の events シート（23列時代）に organizer / contact のヘッダを後付けする。
// 値のない既存行は空欄のまま = 自主公演扱いになるので移行時の書き換えは不要。
function ensureEventColumns_(sheet) {
  if (!sheet) return;
  const header = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), EVENT_COL_COUNT)).getValues()[0];
  if (header[23] !== 'organizer' || header[24] !== 'contact' || header[25] !== 'cohost') {
    sheet.getRange(1, 24, 1, 3).setValues([['organizer', 'contact', 'cohost']]);
    sheet.getRange(1, 1, 1, EVENT_COL_COUNT).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
  }
}

// スプレッドシート上から一度だけ手動実行する移行用エントリポイント。
function migrateAddOrganizerColumns() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  ensureEventColumns_(ss.getSheetByName(SHEET_EVENTS));
  console.log('events シートに organizer / contact 列を追加しました');
}

function getEventById(eventId) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_EVENTS);
  if (!sheet) return null;

  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === eventId) {
      return {
        event_id: data[i][0],
        title: data[i][1],
        description: data[i][2],
        date: formatDate(data[i][3]),
        time_open: formatTime(data[i][4]),
        time_start: formatTime(data[i][5]),
        time_end: formatTime(data[i][6]),
        venue_name: data[i][7],
        venue_address: data[i][8],
        venue_access: data[i][9],
        capacity: data[i][10],
        reserved_count: data[i][11] || 0,
        waitlist_count: data[i][12] || 0,
        price_general: data[i][13],
        price_member: data[i][14],
        price_includes: data[i][15],
        accept_start: data[i][16],
        accept_end: data[i][17],
        status: data[i][18],
        image_url: data[i][19],
        created_at: data[i][20],
        updated_at: data[i][21],
        program: data[i][22] || '',
        organizer: data[i][23] || '',   // 主催（24列目）
        contact: data[i][24] || '',     // 問い合わせ先（25列目）
        cohost: data[i][25] || ''       // 共催（26列目）
      };
    }
  }
  return null;
}

// 公開一覧の分類専用。日本時間の公演翌々日 00:00 に過去公演へ移す。
// 予約期限・受付可否の判定には使用しない。
function getEventArchiveAt_(value) {
  const day = value instanceof Date
    ? (isNaN(value.getTime()) ? '' : Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd'))
    : String(value == null ? '' : value).trim();
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(day);
  if (!match) return NaN;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const date = Number(match[3]);
  const calendarDay = new Date(Date.UTC(year, month, date));
  if (calendarDay.getUTCFullYear() !== year || calendarDay.getUTCMonth() !== month || calendarDay.getUTCDate() !== date) return NaN;
  return Date.UTC(year, month, date + 2) - 9 * 60 * 60 * 1000;
}

// 公開サイト向けの空き具合。'' = 定員なし / 'available' = 余裕あり /
// 'few' = あと少し（残りが定員の3割以下）/ 'full' = 満席
function getSeatStatus_(capacityValue, reservedValue) {
  const capacity = parseInt(capacityValue, 10) || 0;
  if (capacity <= 0) return '';
  const remaining = capacity - (parseInt(reservedValue, 10) || 0);
  if (remaining <= 0) return 'full';
  if (remaining <= Math.ceil(capacity * 0.3)) return 'few';
  return 'available';
}

function getPublicEvents() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_EVENTS);
  if (!sheet) return [];

  const data = sheet.getDataRange().getValues();
  const events = [];
  const now = new Date();

  for (let i = 1; i < data.length; i++) {
    const status = data[i][18];
    if (status === 'open' || status === 'full' || status === 'published' || status === 'inquiry') {
      const archiveAt = getEventArchiveAt_(data[i][3]);
      if (now.getTime() < archiveAt) {
        events.push({
          event_id: data[i][0],
          title: data[i][1],
          description: data[i][2],
          date: formatDate(data[i][3]),
          time_open: formatTime(data[i][4]),
          time_start: formatTime(data[i][5]),
          time_end: formatTime(data[i][6]),
          venue_name: data[i][7],
          venue_address: data[i][8],
          // 定員・予約数は公開しない。空き具合の区分だけ返す。
          seat_status: getSeatStatus_(data[i][10], data[i][11]),
          price_general: data[i][13],
          price_member: data[i][14],
          price_includes: data[i][15],
          status: status,
          image_url: data[i][19],
          program: data[i][22] || '',  // 出し物（23列目）
          organizer: data[i][23] || '',  // 主催（24列目）
          contact: data[i][24] || '',    // 問い合わせ先（25列目・外部主催のとき表示）
          cohost: data[i][25] || ''      // 共催（26列目）
        });
      }
    }
  }

  events.sort((a, b) => new Date(a.date) - new Date(b.date));
  return events;
}

// 日本時間の公演翌々日になったイベントを新しい順に返す。draft は出さない。
// 申し込みには使わないので、料金や残席などの申し込み系の列は返さない。
function getPastEvents() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_EVENTS);
  if (!sheet) return [];

  const data = sheet.getDataRange().getValues();
  const events = [];
  const now = new Date();

  for (let i = 1; i < data.length; i++) {
    const status = data[i][18];
    if (!status || status === 'draft') continue;
    const archiveAt = getEventArchiveAt_(data[i][3]);
    if (isNaN(archiveAt) || now.getTime() < archiveAt) continue;

    events.push({
      event_id: data[i][0],
      title: data[i][1],
      performer: data[i][2],            // description 列 = 出演者
      date: formatDate(data[i][3]),
      time_start: formatTime(data[i][5]),
      venue_name: data[i][7],
      venue_address: data[i][8],
      status: status,
      image_url: data[i][19],
      program: data[i][22] || '',
      organizer: data[i][23] || '',
      cohost: data[i][25] || ''
    });
  }

  events.sort((a, b) => new Date(b.date) - new Date(a.date));
  return events;
}

function getAllEvents() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_EVENTS);
  if (!sheet) return [];

  const data = sheet.getDataRange().getValues();
  const events = [];

  for (let i = 1; i < data.length; i++) {
    events.push({
      event_id: data[i][0],
      title: data[i][1],
      description: data[i][2],
      date: formatDate(data[i][3]),
      time_open: formatTime(data[i][4]),
      time_start: formatTime(data[i][5]),
      time_end: formatTime(data[i][6]),
      venue_name: data[i][7],
      venue_address: data[i][8],
      venue_access: data[i][9],
      capacity: data[i][10],
      reserved_count: data[i][11] || 0,
      waitlist_count: data[i][12] || 0,
      price_general: data[i][13],
      price_member: data[i][14],
      price_includes: data[i][15],
      accept_start: data[i][16],
      accept_end: data[i][17],
      status: data[i][18],
      image_url: data[i][19],
      created_at: data[i][20],
      updated_at: data[i][21],
      program: data[i][22] || '',  // 出し物（23列目）
      organizer: data[i][23] || '',  // 主催（24列目）
      contact: data[i][24] || '',    // 問い合わせ先（25列目）
      cohost: data[i][25] || ''      // 共催（26列目）
    });
  }

  events.sort((a, b) => new Date(b.date) - new Date(a.date));
  return events;
}

// ===== 管理者用：会員一覧取得 =====
function getMembers() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!sheet) return [];

  const data = sheet.getDataRange().getValues();
  const members = [];

  for (let i = 1; i < data.length; i++) {
    members.push({
      member_id: data[i][0],
      name: data[i][1],
      name_kana: data[i][2],
      email: data[i][3],
      email_verified: data[i][4],
      phone: data[i][5],
      line_id: data[i][6],
      line_name: data[i][7],
      region: data[i][8],
      plan: data[i][10],
      status: data[i][11],
      event_count: data[i][12],
      registered_at: data[i][14],
      verified_at: data[i][15]
    });
  }

  return members;
}

// ===== 管理者用：予約一覧取得 =====
function getReservations(eventId) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_RESERVATIONS);
  if (!sheet) return [];

  const data = sheet.getDataRange().getValues();
  const reservations = [];

  // イベント情報を取得（タイトルと日付を含めるため）
  const eventsSheet = ss.getSheetByName(SHEET_EVENTS);
  const eventsData = eventsSheet ? eventsSheet.getDataRange().getValues() : [];
  const eventMap = {};
  for (let i = 1; i < eventsData.length; i++) {
    eventMap[eventsData[i][0]] = {
      title: eventsData[i][1],
      date: formatDate(eventsData[i][3])
    };
  }

  for (let i = 1; i < data.length; i++) {
    const resEventId = data[i][1];

    // eventIdでフィルタリング（指定された場合）
    if (eventId && resEventId !== eventId) continue;

    const eventInfo = eventMap[resEventId] || { title: '不明', date: '' };

    reservations.push({
      reservation_id: data[i][0],
      event_id: resEventId,
      event_title: eventInfo.title,
      event_date: eventInfo.date,
      member_id: data[i][2],
      name: data[i][3],
      name_kana: data[i][4],
      email: data[i][5],
      email_verified: data[i][6],
      phone: data[i][7],
      party_size: data[i][8],
      channel: data[i][9],
      status: data[i][10],
      is_member: data[i][11],
      reserved_at: data[i][16],
      confirmed_at: data[i][17],
      notes: data[i][20]
    });
  }

  // 予約日時で降順ソート
  reservations.sort((a, b) => new Date(b.reserved_at || 0) - new Date(a.reserved_at || 0));
  return reservations;
}

function updateEventReservedCount(eventId, addCount) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_EVENTS);
  if (!sheet) return;

  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === eventId) {
      const currentCount = parseInt(data[i][11], 10) || 0;
      const newCount = currentCount + (parseInt(addCount, 10) || 0);
      const capacity = parseInt(data[i][10], 10) || 0;
      const row = i + 1;

      sheet.getRange(row, 12).setValue(newCount); // reserved_count

      // 満席チェック（定員空欄・0 は定員なしなので満席にしない）
      if (capacity > 0 && newCount >= capacity) {
        sheet.getRange(row, 19).setValue('full'); // status
      }
      break;
    }
  }
}

function saveEvent(data) {
  if (!verifyAdmin(data.adminEmail, data.adminPassword)) {
    return { success: false, message: 'Unauthorized' };
  }

  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = ss.getSheetByName(SHEET_EVENTS);

  if (!sheet) {
    sheet = ss.insertSheet(SHEET_EVENTS);
    sheet.appendRow([
      'event_id', 'title', 'description', 'date', 'time_open', 'time_start', 'time_end',
      'venue_name', 'venue_address', 'venue_access', 'capacity', 'reserved_count', 'waitlist_count',
      'price_general', 'price_member', 'price_includes', 'accept_start', 'accept_end',
      'status', 'image_url', 'created_at', 'updated_at', 'program',
      'organizer', 'contact', 'cohost'
    ]);
    sheet.getRange(1, 1, 1, EVENT_COL_COUNT).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }
  ensureEventColumns_(sheet);

  const now = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');

  if (data.eventId) {
    // 更新
    const sheetData = sheet.getDataRange().getValues();
    for (let i = 1; i < sheetData.length; i++) {
      if (sheetData[i][0] === data.eventId) {
        const row = i + 1;
        sheet.getRange(row, 2).setValue(data.title);
        sheet.getRange(row, 3).setValue(data.description || '');
        sheet.getRange(row, 4).setValue(data.date);
        sheet.getRange(row, 5).setValue(data.timeOpen || '');
        sheet.getRange(row, 6).setValue(data.timeStart);
        sheet.getRange(row, 7).setValue(data.timeEnd || '');
        sheet.getRange(row, 8).setValue(data.venueName);
        sheet.getRange(row, 9).setValue(data.venueAddress);
        sheet.getRange(row, 10).setValue(data.venueAccess || '');
        sheet.getRange(row, 11).setValue(data.capacity);
        sheet.getRange(row, 14).setValue(data.priceGeneral);
        sheet.getRange(row, 15).setValue(data.priceMember || '');
        sheet.getRange(row, 16).setValue(data.priceIncludes || '');
        sheet.getRange(row, 19).setValue(data.status);
        sheet.getRange(row, 20).setValue(data.imageUrl || '');
        sheet.getRange(row, 22).setValue(now);
        sheet.getRange(row, 23).setValue(data.program || '');   // 出し物
        sheet.getRange(row, 24).setValue(data.organizer || '');  // 主催
        sheet.getRange(row, 25).setValue(data.contact || '');    // 問い合わせ先
        sheet.getRange(row, 26).setValue(data.cohost || '');     // 共催
        return { success: true, eventId: data.eventId };
      }
    }
    return { success: false, message: 'Event not found' };
  } else {
    // 新規作成
    const eventId = generateEventId(data.date);
    sheet.appendRow([
      eventId,
      data.title,
      data.description || '',
      data.date,
      data.timeOpen || '',
      data.timeStart,
      data.timeEnd || '',
      data.venueName,
      data.venueAddress,
      data.venueAccess || '',
      data.capacity,
      0, // reserved_count
      0, // waitlist_count
      data.priceGeneral,
      data.priceMember || '',
      data.priceIncludes || '',
      '', // accept_start
      '', // accept_end
      data.status || 'draft',
      data.imageUrl || '',
      now,
      now,
      data.program || '',    // 出し物（23列目）
      data.organizer || '',  // 主催（24列目）
      data.contact || '',    // 問い合わせ先（25列目）
      data.cohost || ''      // 共催（26列目）
    ]);
    return { success: true, eventId: eventId };
  }
}

// 白河移転（2026年2月10日）以降の出演履歴を events シートに投入する。
// GAS エディタから一度だけ手動実行する想定。
// 同じ event_id が既にある行は「触らない」— 既存の入力を上書きしないため。
function seedPastEvents() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_EVENTS);
  if (!sheet) {
    console.log('events シートがありません。先に saveEvent か setupTestData を実行してください');
    return;
  }
  ensureEventColumns_(sheet);

  const PERFORMER = '三遊亭円左衛門';
  // [event_id, date, time_start, title, venue_name, venue_address, program(内容), organizer]
  const RECORDS = [
    ['EV-20260308-01', '2026-03-08', '19:00', '下新田寄席', '下新田コミュニティセンター', '', '「巌流島」「らくだ」', ''],
    ['EV-20260321-01', '2026-03-21', '10:00', '南湖フェスティバル', '南湖', '', '司会', ''],
    ['EV-20260328-01', '2026-03-28', '16:00', 'ふれあい寄席', 'フレッシュタウン', '埼玉県北葛飾郡杉戸町', '「巌流島」「らくだ」', ''],
    ['EV-20260331-01', '2026-03-31', '', '須賀川ウルトラFM 出演', '須賀川ウルトラFM', '', 'フリートーク', ''],
    ['EV-20260419-01', '2026-04-19', '', '龍興寺 落語会', '龍興寺', '', '「火焔太鼓」', ''],
    ['EV-20260428-01', '2026-04-28', '', '福島FM 出演', '福島FM', '', 'フリートーク', ''],
    ['EV-20260515-01', '2026-05-15', '', '賢聖会', '食堂あさどら', '', '「時そば」', ''],
    ['EV-20260610-01', '2026-06-10', '', '第1回落語【風と曼荼羅】', 'おでん 髪と台詞', '', '「たらちね」「蒟蒻問答」', '三晶プロダクション']
  ];

  const existing = {};
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) existing[data[i][0]] = true;

  const now = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');
  let added = 0;
  const skipped = [];

  RECORDS.forEach(r => {
    if (existing[r[0]]) { skipped.push(r[0]); return; }
    sheet.appendRow([
      r[0],        // 0: event_id
      r[3],        // 1: title
      PERFORMER,   // 2: description（出演者）
      r[1],        // 3: date
      '',          // 4: time_open
      r[2],        // 5: time_start
      '',          // 6: time_end
      r[4],        // 7: venue_name
      r[5],        // 8: venue_address
      '',          // 9: venue_access
      0,           // 10: capacity
      0,           // 11: reserved_count
      0,           // 12: waitlist_count
      '',          // 13: price_general
      '',          // 14: price_member
      '',          // 15: price_includes
      '',          // 16: accept_start
      '',          // 17: accept_end
      'closed',    // 18: status（終了済み）
      '',          // 19: image_url
      now,         // 20: created_at
      now,         // 21: updated_at
      r[6],        // 22: program（内容）
      r[7],        // 23: organizer
      ''           // 24: contact
    ]);
    added++;
  });

  console.log('過去公演を ' + added + ' 件追加しました');
  if (skipped.length) console.log('既に存在するためスキップ: ' + skipped.join(', '));
}

function deleteEvent(data) {
  if (!verifyAdmin(data.adminEmail, data.adminPassword)) {
    return { success: false, message: 'Unauthorized' };
  }

  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_EVENTS);
  if (!sheet) {
    return { success: false, message: 'Events sheet not found' };
  }

  const sheetData = sheet.getDataRange().getValues();
  for (let i = 1; i < sheetData.length; i++) {
    if (sheetData[i][0] === data.eventId) {
      sheet.deleteRow(i + 1);
      return { success: true, message: 'Event deleted' };
    }
  }

  return { success: false, message: 'Event not found' };
}

// ===== 会員ID検証 =====
function verifyMemberId(memberId, email) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!sheet) return { valid: false };

  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === memberId && data[i][3] === email && data[i][11] === 'active') {
      return { valid: true, name: data[i][1] };
    }
  }
  return { valid: false };
}

// ===== 予約・会員一覧取得 =====
// getReservations / getMembers はこの下に「重複定義」があったが削除した。
// JS は後勝ちのため、旧・簡易版が上の詳細版（notes / event_title / name_kana /
// line_id を含む）を上書きしてしまい、管理画面に備考等が出ない原因になっていた。
// 詳細版（getMembers は :1475 付近、getReservations は :1503 付近）を唯一の定義とする。

// ===== 管理者認証 =====
function adminLogin(email, password) {
  if (!email || !password) {
    return { success: false, message: 'Email and password required' };
  }
  if (verifyAdmin(email, password)) {
    return { success: true };
  }
  return { success: false, message: 'Invalid credentials' };
}

function verifyAdmin(email, password) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = ss.getSheetByName(SHEET_ADMIN);

  if (!sheet) {
    sheet = ss.insertSheet(SHEET_ADMIN);
    sheet.appendRow(['メールアドレス', 'パスワード', '名前', '権限', '作成日']);
    sheet.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
    sheet.appendRow(['admin@mitsuakira.com', 'admin123', '管理者', 'admin', Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd')]);
    return false;
  }

  // シートの値は必ず文字列に直してから比べる。
  // スプレッドシートは数字だけのパスワードを「数値」として返すため、
  // 素の === だと 12345678（数値）と "12345678"（文字列）が一致せず、
  // 正しいパスワードを入力しても永久にログインできない。
  // 前後の空白も落とす。セルに紛れ込んだ空白は目で見て気づけない。
  const norm = v => String(v === null || v === undefined ? '' : v).trim();

  const inputEmail = norm(email).toLowerCase();
  const inputPass = norm(password);
  if (!inputEmail || !inputPass) return false;

  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    const rowEmail = norm(data[i][0]).toLowerCase();
    const rowPass = norm(data[i][1]);

    // 空欄の行が空入力と一致してしまわないように弾く
    if (!rowEmail || !rowPass) continue;

    if (rowEmail === inputEmail && rowPass === inputPass) {
      return true;
    }
  }
  return false;
}

// ===== メール送信 =====
function sendReservationConfirmationEmail(info) {
  if (!info || !info.email || !info.token) {
    console.error('sendReservationConfirmationEmail: invalid info', JSON.stringify(info));
    throw new Error('Invalid email info');
  }

  const gasUrl = WEBAPP_URL;
  const confirmUrl = `${gasUrl}?action=confirmReservation&token=${info.token}`;

  const subject = '【三晶プロダクション】お申し込み確認';

  const body = `
${info.name} 様

イベントへのお申し込みありがとうございます。

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
■ ご予約内容（仮予約）
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

イベント: ${info.eventTitle}
開催日: ${info.eventDate} ${info.eventTime}
会場: ${info.venueName}
参加人数: ${info.partySize}名
料金: ${info.price.toLocaleString()}円

申込番号: ${info.reservationId}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
■ 予約を確定するには
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

以下のリンクをクリックして、予約を確定してください。
（24時間以内にクリックしないと予約は無効になります）

▼ 予約を確定する
${confirmUrl}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${info.wantsToRegister ? `
■ サポーター登録について

予約確定と同時にサポーター会員登録も完了します。
次回公演の先行案内などをお届けいたします。

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
` : ''}
${reservationNoteBlock_()}※このメールに心当たりがない場合は、このメールを破棄してください。

${mailSignature_()}
`;

  sendOfficialMail_(info.email, subject, body);
}

function sendReservationConfirmedEmail(info) {
  const subject = '【三晶プロダクション】ご予約確定のお知らせ';

  const body = `
${info.name} 様

ご予約が確定しました。
当日のご来場を心よりお待ちしております。

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
■ ご予約内容
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

申込番号: ${info.reservationId}
イベント: ${info.eventTitle}
開催日: ${info.eventDate} ${info.eventTime}
会場: ${info.venueName}
住所: ${info.venueAddress}
参加人数: ${info.partySize}名
料金: ${info.price.toLocaleString()}円

━━━━━━━━━━━━━━━━━━━━━━━━━━━━

当日は開場時間に合わせてお越しください。

キャンセルをご希望の場合は、お早めにご連絡ください。

${mailSignature_()}

〒961-0905
福島県白河市道場小路 31-14
─────────────────────────
`;

  sendOfficialMail_(info.email, subject, body);
}

function sendMemberConfirmationEmail(info) {
  const gasUrl = WEBAPP_URL;
  const confirmUrl = `${gasUrl}?action=confirmMember&token=${info.token}`;

  const subject = '【三晶プロダクション】サポーター登録確認';

  const body = `
${info.name} 様

サポーター登録のお申し込みありがとうございます。

以下のリンクをクリックして、登録を完了してください。
（24時間以内にクリックしないと登録は無効になります）

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
▼ 登録を完了する
${confirmUrl}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

※このメールに心当たりがない場合は、このメールを破棄してください。

${mailSignature_()}
`;

  sendOfficialMail_(info.email, subject, body);
}

function sendMemberWelcomeEmail(info) {
  if (!info || !info.email || !info.memberId) {
    console.error('sendMemberWelcomeEmail: invalid info', JSON.stringify(info));
    throw new Error('Invalid member info');
  }

  const subject = `【三晶プロダクション】サポーター登録完了 - 会員番号: ${info.memberId}`;

  const body = `
${info.name} 様

三晶プロダクションのサポーターにご登録いただき、
誠にありがとうございます。

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
■ 会員情報
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

会員番号: ${info.memberId}
メールアドレス: ${info.email}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━

上記の会員番号は、イベント申し込み時に
会員価格が適用されます。大切に保管してください。

今後、以下のような情報をお届けいたします：
・落語会の先行案内
・サポーター限定イベント情報
・その他お得な情報

白河から世界へ、落語の未来を共に創っていただけることを
心より嬉しく思います。

${mailSignature_()}

〒961-0905
福島県白河市道場小路 31-14
─────────────────────────
`;

  sendOfficialMail_(info.email, subject, body);
}

// ===== メール送信ログ =====
function logEmail(toEmail, toName, subject, template, relatedId, status) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = ss.getSheetByName(SHEET_EMAIL_LOG);

  if (!sheet) {
    sheet = ss.insertSheet(SHEET_EMAIL_LOG);
    sheet.appendRow(['log_id', 'to_email', 'to_name', 'subject', 'template', 'related_id', 'status', 'sent_at', 'error_message']);
    sheet.getRange(1, 1, 1, 9).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }

  const logId = 'LOG-' + Date.now();
  const now = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');

  sheet.appendRow([logId, toEmail, toName, subject, template, relatedId, status, now, '']);
}

// ===== ユーティリティ =====
function generateToken() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let token = '';
  for (let i = 0; i < 64; i++) {
    token += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return token;
}

function generateMemberId(sheet) {
  const data = sheet.getDataRange().getValues();
  let maxNum = 0;

  for (let i = 1; i < data.length; i++) {
    const id = data[i][0];
    if (id && typeof id === 'string' && id.startsWith('MP-')) {
      const num = parseInt(id.substring(3), 10);
      if (!isNaN(num) && num > maxNum) maxNum = num;
    }
  }

  return 'MP-' + String(maxNum + 1).padStart(4, '0');
}

function generateEventId(date) {
  const dateStr = date.replace(/-/g, '');
  return 'EV-' + dateStr + '-01';
}

function generateReservationId(sheet, dateStr) {
  const data = sheet.getDataRange().getValues();
  let maxNum = 0;

  for (let i = 1; i < data.length; i++) {
    const id = data[i][0];
    if (id && typeof id === 'string' && id.startsWith('RS-' + dateStr)) {
      const num = parseInt(id.split('-')[2], 10);
      if (!isNaN(num) && num > maxNum) maxNum = num;
    }
  }

  return 'RS-' + dateStr + '-' + String(maxNum + 1).padStart(3, '0');
}

function formatDate(value) {
  if (!value) return '';
  if (value instanceof Date) {
    return Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd');
  }
  return String(value);
}

function formatTime(value) {
  if (!value) return '';
  if (value instanceof Date) {
    return Utilities.formatDate(value, 'Asia/Tokyo', 'HH:mm');
  }
  return String(value);
}

// ===== HTML生成 =====
function createErrorPage(message) {
  return HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>エラー - 三晶プロダクション</title>
      <style>
        body { font-family: "Noto Sans JP", sans-serif; text-align: center; padding: 50px 20px; background: #F5F0E8; }
        .error { color: #8B0A1A; }
        h1 { font-size: 24px; margin-bottom: 20px; }
        p { color: #555; line-height: 1.8; }
        a { color: #8B0A1A; }
      </style>
    </head>
    <body>
      <h1 class="error">エラー</h1>
      <p>${message}</p>
      <p><a href="${SITE_URL}">サイトに戻る</a></p>
    </body>
    </html>
  `);
}

function createSuccessPage(message, id) {
  return HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>完了 - 三晶プロダクション</title>
      <style>
        body { font-family: "Noto Sans JP", sans-serif; text-align: center; padding: 50px 20px; background: #F5F0E8; }
        .success { color: #2A5C3D; }
        h1 { font-size: 24px; margin-bottom: 20px; }
        p { color: #555; line-height: 1.8; }
        .id { font-family: monospace; color: #8B0A1A; font-size: 18px; }
        a { color: #8B0A1A; }
      </style>
    </head>
    <body>
      <h1 class="success">✅ ${message}</h1>
      ${id ? `<p class="id">${id}</p>` : ''}
      <p><a href="${SITE_URL}">サイトに戻る</a></p>
    </body>
    </html>
  `);
}

function createMemberSuccessPage(memberId, name) {
  return HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>サポーター登録完了 - 三晶プロダクション</title>
      <style>
        body { font-family: "Noto Sans JP", sans-serif; text-align: center; padding: 50px 20px; background: #F5F0E8; }
        .success { color: #2A5C3D; }
        h1 { font-size: 24px; margin-bottom: 20px; }
        p { color: #555; line-height: 1.8; }
        .member-id { font-family: monospace; color: #8B0A1A; font-size: 24px; font-weight: bold; padding: 20px; background: white; margin: 20px auto; max-width: 300px; }
        a { color: #8B0A1A; }
        .btn { display: inline-block; padding: 15px 30px; background: #8B0A1A; color: white; text-decoration: none; margin-top: 20px; }
      </style>
    </head>
    <body>
      <h1 class="success">🎉 サポーター登録完了</h1>
      <p>${name} 様</p>
      <p>サポーター登録が完了しました。</p>
      <p>会員番号:</p>
      <div class="member-id">${memberId}</div>
      <p>この会員番号はイベント申し込み時に<br>会員価格が適用されます。</p>
      <a href="${SITE_URL}" class="btn">サイトに戻る</a>
    </body>
    </html>
  `);
}

// ===== テスト関数 =====
function testSetup() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  // イベントシートを作成
  let eventSheet = ss.getSheetByName(SHEET_EVENTS);
  if (!eventSheet) {
    eventSheet = ss.insertSheet(SHEET_EVENTS);
    eventSheet.appendRow([
      'event_id', 'title', 'description', 'date', 'time_open', 'time_start', 'time_end',
      'venue_name', 'venue_address', 'venue_access', 'capacity', 'reserved_count', 'waitlist_count',
      'price_general', 'price_member', 'price_includes', 'accept_start', 'accept_end',
      'status', 'image_url', 'created_at', 'updated_at', 'program',
      'organizer', 'contact', 'cohost'
    ]);
    eventSheet.getRange(1, 1, 1, EVENT_COL_COUNT).setFontWeight('bold').setBackground('#1A2840').setFontColor('#FFFFFF');
    eventSheet.setFrozenRows(1);
  }

  Logger.log('Setup complete');
}
