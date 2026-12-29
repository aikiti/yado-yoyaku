/**
 * Gemini に渡すもの（JSON スキーマ・説明文・送る形）と、返ってきたものの読み取り。
 * GAS の機能は使わない。送るのは gas_gemini.js（GAS）と test/live_gemini.js（Node）。
 *
 * Interactions API（2026-11 時点の推奨）を使う。
 *   POST https://generativelanguage.googleapis.com/v1beta/interactions
 *   ヘッダ: x-goog-api-key / Content-Type: application/json / Api-Revision
 *   store: false（中身をサーバーに残さない）。温度は送らない（新しいモデルでは無視される）。
 */
var YSchema = (function () {
  var ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  var API_REVISION = '2026-05-20';
  var KINDS = ['new', 'change', 'cancel', 'inquiry', 'not_booking'];
  var MAX_BODY = 12000;

  function nstr(desc) { return { type: ['string', 'null'], description: desc }; }
  function nint(desc) { return { type: ['integer', 'null'], description: desc }; }

  function dateObj(desc) {
    return {
      type: 'object',
      description: desc,
      properties: {
        year: nint('本文に書かれた年（西暦4桁）。書かれていなければ null。補わない'),
        month: nint('月（1〜12）。書かれていなければ null'),
        day: nint('日（1〜31）。書かれていなければ null'),
        weekday_text: nstr('この日付のそばに書かれた曜日をそのまま（例: 土、土曜日、Sat）。なければ null'),
        time: nstr('時刻。チェックインでは到着予定時刻があればそれ、なければチェックイン開始時刻。書かれたとおり（例: 15:00、16:00ごろ）。なければ null'),
        text: nstr('この日付が書かれている部分を本文からそのまま抜き出したもの（言い換えない）。なければ null')
      },
      required: ['year', 'month', 'day', 'weekday_text', 'time', 'text']
    };
  }

  function schema(roomIds) {
    return {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: KINDS, description: 'メールの種類' },
        not_booking_type: nstr('kind が not_booking のときの中身（口コミ／請求／お知らせ／リマインド／メッセージ／その他）。それ以外は null'),
        site: nstr('予約サイト・予約システムの名前（書かれたとおり）'),
        facility: nstr('施設名・宿の名前（書かれたとおり）'),
        booking_numbers: { type: 'array', items: { type: 'string' }, description: 'この予約を指す番号（予約番号・予約ID・Booking ref・Reservation No. など）をすべて。会員番号・施設コード・電話番号・郵便番号は入れない。なければ空の配列' },
        booking_number_text: nstr('予約番号が書かれている部分をそのまま抜き出したもの'),
        guest_name: nstr('予約した人（代表者）の氏名。書かれたとおり'),
        checkin: dateObj('チェックイン（到着）の日'),
        checkout: dateObj('チェックアウト（出発）の日'),
        nights: nint('泊数が数字で書かれていればその数。書かれていなければ null。日付から計算しない'),
        nights_text: nstr('泊数が書かれている部分をそのまま'),
        rooms: {
          type: 'array',
          description: '予約された部屋ごとに1つ',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: '部屋（客室・部屋タイプ）の書かれ方をそのまま' },
              guess: { type: 'string', enum: roomIds.concat(['UNKNOWN']), description: '部屋の一覧で当たりそうなもの。分からなければ UNKNOWN' },
              adults: nint('この部屋の大人の数（部屋ごとに書かれているときだけ）'),
              children: nint('この部屋の子どもの数（部屋ごとに書かれているときだけ）')
            },
            required: ['text', 'guess', 'adults', 'children']
          }
        },
        adults: nint('大人の合計'),
        children: nint('子ども（小学生以下。幼児・添い寝は除く）の合計'),
        infants: nint('幼児・添い寝の合計'),
        people_text: nstr('人数が書かれている部分をそのまま'),
        breakfast: { type: 'string', enum: ['yes', 'no', 'unknown'], description: '朝食つきか。プラン名などから読み取れるときだけ yes / no' },
        plan: nstr('プラン名'),
        amount: nint('合計金額（円）。なければ null'),
        requests: nstr('お客様の要望・メッセージ（短く）'),
        concerns: { type: 'array', items: { type: 'string' }, description: '読んでいて気になった点（日付と曜日の食い違い、書かれていない項目など）。短い日本語で' }
      },
      required: ['kind', 'not_booking_type', 'site', 'facility', 'booking_numbers', 'booking_number_text', 'guest_name',
        'checkin', 'checkout', 'nights', 'nights_text', 'rooms', 'adults', 'children', 'infants', 'people_text',
        'breakfast', 'plan', 'amount', 'requests', 'concerns']
    };
  }

  /** 差出人のアドレスは名前とドメインだけにする（個人のアドレスを AI に送らない） */
  function maskFrom(from) {
    return String(from || '').replace(/[A-Za-z0-9._%+\-]+@([A-Za-z0-9.\-]+\.[A-Za-z]{2,})/g, '…@$1');
  }

  // ---- 本文の中の個人の情報を伏せる（AI に送らない） ----
  // 住所・郵便番号も伏せる。見直し（漏れ・伏せすぎ・コードの3つの目）で出た形を受けて、
  // 「行の頭の最初のコロンまでが見出し」とみなす作りをやめた。行の中の見出しの言葉を全部探し、次の見出しまでを値として伏せる。
  // ここで見る文字は、すべて NFKC にそろえたあと（全角の「：」「（）」「　」「＜＞」は半角、℡ は TEL になる）。

  // 見出しの言葉。日本語は語の切れ目を見ない（宿泊代表者連絡先・現住所）。英語は語の切れ目で見る（Hotel の tel・Cancellation の cell に当てない）
  var W_JP = '郵便番号|住所|所在地|都道府県|お住まい|居住地|自宅|市区町村|番地|電話|携帯|連絡先|ファックス|ケータイ|电话|手机|手機';
  var W_EN = 'postal ?code|post ?code|postcode|zip ?code|zipcode|zip|street address|address|street|addr|city|town|state|province|prefecture|' +
    'telephone|tel|phone|mobile|fax|cellphone|cell|handphone|whatsapp|contact';
  // 「:」がなくても見出しとみなす言葉（欄の頭だけ。「ご住所 東京都…」「Phone 9123 4567」「住所東京都…」）
  var W_JP_BARE = '郵便番号|住所|所在地|都道府県|市区町村|お住まい|電話|携帯|連絡先|ケータイ';
  var W_EN_BARE = 'postal ?code|post ?code|postcode|zip ?code|zipcode|zip|street address|home address|billing address|address|telephone|tel|phone|mobile|fax';
  // 見出しの言葉のうしろに付くもの（電話番号・電話番号(携帯)・TEL1・Phone number・Tel No.）。
  // 欄の頭の「:」のない見出しでは数字を付けない（「TEL 090-…」「電話09012345678」の 0 を見出しに取らない）。かっこの中に数字があるもの（(0000)）も取らない
  var JP_SUFFIX = '(?:番号|no\\.?)?\\d?(?:\\s?\\([^()\\d\\n]{1,12}\\))?';
  var EN_SUFFIX = '\\.?(?:\\s?(?:number|no\\.?|num|#|line\\s?\\d))?(?:\\s?\\d)?(?:\\s?\\([^()\\d\\n]{1,12}\\))?';
  var JP_SUFFIX_BARE = '(?:番号|no\\.?)?(?:\\s?\\([^()\\d\\n]{1,12}\\))?';
  var EN_SUFFIX_BARE = '\\.?(?:\\s?(?:number|no\\.?|num|#))?(?:\\s?\\([^()\\d\\n]{1,12}\\))?';
  var EN_PREFIX = '(?:(?:guest|guest\'s|guest’s|customer|customer\'s|primary|emergency|booker|property|hotel|e-?mail|ip)\\s+)?';
  var LEAD = '[\\s●■◆◇□・*\\-【\\[<「(《>]*';
  var CLOSE = '[】\\]>」)》■]';
  // 見出しと値のはっきりした区切り: 「:」「=」と閉じかっこ（【電話番号】・<住所>・■ご住所■）
  var SEP = '(\\s*[:=]\\s*|\\s*' + CLOSE + '\\s*)';
  var RX_JP_LABEL = new RegExp('(' + W_JP + ')' + JP_SUFFIX + SEP, 'gi');
  var RX_EN_LABEL = new RegExp('(^|[^A-Za-z])(' + EN_PREFIX + ')(' + W_EN + ')(?![A-Za-z])' + EN_SUFFIX + SEP, 'gi');
  // 欄の頭の見出し（区切りが空白・「 - 」・閉じかっこ・なし）。「なし」は、すぐ後ろが数字・+・(・〒・都道府県のときだけ（「電話します」「住所変更」に当てない）
  var RX_BARE = new RegExp('^(' + LEAD + ')(?:([^\\s\\d:=]{0,6}?)(' + W_JP_BARE + ')' + JP_SUFFIX_BARE + '|(' + EN_PREFIX + ')(' + W_EN_BARE + ')(?![A-Za-z])' + EN_SUFFIX_BARE + ')' +
    '(\\s*' + CLOSE + '\\s*|\\s+-\\s+|\\s+|(?=[\\d+(〒]|北海道|東京都|京都府|大阪府|[^\\s\\d]{2,3}県))(?=[^\\s:=])', 'i');
  // 見出しだけの欄（値が次の欄か次の行にある。HTML の表・「Address⏎1 Sample Road」）
  // 弱い英語の電話の言葉（Contact・Cell など）は、すぐ後ろが番号（数字・+・かっこ）のときだけ欄の頭の見出しにする（「Contact us」に当てない）。かっこの組は RX_BARE とそろえてある
  var RX_BARE_WEAK = new RegExp('^(' + LEAD + ')()()(' + EN_PREFIX + ')(contact|cellphone|cell|handphone|whatsapp)(?![A-Za-z])' + EN_SUFFIX_BARE +
    '(\\s*' + CLOSE + '\\s*|\\s+-\\s+|\\s+)(?=[\\d+(])', 'i');
  var RX_JP_ALONE = new RegExp('^' + LEAD + '([^\\s\\d:=]{0,8}?)(' + W_JP + ')' + JP_SUFFIX + '\\s*(?:[:=\\-]|' + CLOSE + ')?\\s*$', 'i');
  var RX_EN_ALONE = new RegExp('^' + LEAD + '((?:[A-Za-z][A-Za-z\'’\\-]*\\s+){0,2}?)(' + W_EN + ')(?![A-Za-z])' + EN_SUFFIX + '\\s*(?:[:=\\-]|' + CLOSE + ')?\\s*$', 'i');
  // 行の途中の「:」のない見出し。すぐ後ろが番号（電話）・番号か〒か都道府県（住所・郵便番号）のときだけ（「お名前:試験 花子 電話番号 9123 4567」）
  var BARE_SEP = '(\\s+-\\s+|\\s+|\\s*' + CLOSE + '\\s*|)';
  var RX_MID = new RegExp('(電話|携帯|連絡先|ケータイ|ファックス|电话|手机|手機)' + JP_SUFFIX_BARE + BARE_SEP + '(?=[\\d+(])' +
    '|(住所|郵便番号)' + JP_SUFFIX_BARE + BARE_SEP + '(?=[\\dA-Za-z〒]|北海道|東京都|京都府|大阪府|[^\\s\\d]{2,3}県)' +
    '|(^|[^A-Za-z])(' + EN_PREFIX + ')(telephone|tel|phone|mobile|fax|cellphone|cell|handphone|whatsapp|contact|address|zip ?code|zip|postal ?code|post ?code)(?![A-Za-z])' +
    EN_SUFFIX_BARE + BARE_SEP + '(?=[\\d+(])', 'gi');
  // 欄の終わりの見出し（「お名前:試験 花子 電話番号<タブ>9123 4567」の「電話番号」）。値は次の欄（区切りがあれば次の行も）
  var RX_JP_TRAIL = new RegExp('(' + W_JP + ')' + JP_SUFFIX + '\\s*([:=\\-]|' + CLOSE + ')?\\s*$', 'i');
  var RX_EN_TRAIL = new RegExp('(^|[^A-Za-z])(' + EN_PREFIX + ')(' + W_EN + ')(?![A-Za-z])' + EN_SUFFIX + '\\s*([:=\\-]|' + CLOSE + ')?\\s*$', 'i');
  // 値の終わり: 次の「見出し:」（数字で始まるもの＝時刻の 16:00 は除く）か「【」
  var RX_BOUND = /(^|[\s\/|、,(){}])([^\s:=\d\/|、,(){}【][^\s:=]{0,19})\s*[:=]|【|(^|[\s\/|、,(){}])((?:TEL|FAX|電話|携帯)(?=\s?[\d(+]))/gi;
  // 宿の所在地・メールアドレスの欄は、お客様の住所ではない
  var FACILITY = /(施設|ホテル|旅館|当館|当宿|property|hotel|e-?mail|メール)/i;
  // 値の欄だと見なさない見出し（見出しだけの欄の次の欄・住所の続きの行が、別の見出しで始まるとき）
  var OTHER_WORDS = 'チェックイン|チェックアウト|到着日?|到着予定(?:時刻)?|出発日?|宿泊日|泊数|人数|大人|子供|子ども|幼児|お部屋|部屋|客室|部屋タイプ|客室タイプ|' +
    'プラン|料金|合計|お名前|氏名|予約者|宿泊者|代表者|予約番号|予約id|予約 id|予約no|受付番号|申込番号|確認番号|予約日|備考|ご要望|メール|メールアドレス|国|国籍|性別|年齢|お食事|食事|' +
    'check-?in|check-?out|arrival|departure|room|room type|guests?|adults?|children|nights?|name|guest name|e-?mail|total|price|plan|country|' +
    'booking|reservation|confirmation|itinerary|notes?|requests?';
  var OTHER_HEAD = new RegExp('^' + '[\\s●■◆◇□・*\\-【\\[<「(《>]*' + '(?:' + OTHER_WORDS + ')(?=[\\s\\d:=【\\[(]|$)', 'i');

  // 電話番号の形
  var DASH = '[\\-‐‑‒–—―−ー]';
  var PH_SEP = '(?:\\s?' + DASH + '\\s?|\\s?\\)\\s?\\(?|\\s?\\(\\s?|\\s|\\.)';
  // 国内: 0 で始まる「2〜5桁-1〜4桁-3〜4桁」「2〜5桁-4〜8桁」「区切りなし10〜11桁」（区切りはハイフンの仲間・長音・空白・かっこ・点）。
  // すぐ前が TEL・FAX でもよい（℡090-…）。組の形と桁数（10〜11）で見るので、日付と時刻（05-03-2027 10:00）は当たらない
  var PH_DOMESTIC = new RegExp('(^|[^0-9A-Za-z]|[Tt][Ee][Ll]|[Ff][Aa][Xx])(\\(?0\\d{1,4}' + PH_SEP + '\\d{1,4}' + PH_SEP + '\\d{3,4}|\\(?0\\d{1,4}' + PH_SEP + '\\d{4,8}|0\\d{9,10})(?![0-9])', 'g');
  // 海外: + と国番号で始まる8〜15桁（+65 9123 4567・+65 91234567・+1 (415) 555-0100・+81 (0)90-1234-5678）。+09:00 のような時差は当たらない
  // かっこは国番号のすぐあとの (415)・(0) と、(+65)91234567 の閉じかっこだけ（番号のあとの「 (18:00以降)」を番号に入れない）
  var INTL_SEP = '[\\s.\\-‐‑‒–—―−ー]{1,2}';
  var PH_INTL = new RegExp('(^|[^0-9A-Za-z])(' +
    '\\+\\s?\\d{1,3}\\s?\\(\\d{1,4}\\)\\s?\\d{1,12}(?:' + INTL_SEP + '\\d{1,12}){0,5}' +
    '|\\+\\d{1,3}\\)\\s?\\d{1,12}(?:' + INTL_SEP + '\\d{1,12}){0,5}' +
    '|\\+\\s?\\d{1,3}(?:' + INTL_SEP + '\\d{1,12}){1,6}' +
    '|\\+\\d{8,15})(?![0-9])', 'g');
  // 海外: 00 で始まる国際電話の書き方（0065 9123 4567・0081-90-1234-5678）。番号の頭（行の頭・空白・かっこ・「:」のあと）だけ。
  // 「090-0000-1111」の中の 0000 には当てない
  var PH_INTL00 = new RegExp('(^|[\\s(:=\\[【])(00\\s?\\d{1,3}(?:' + INTL_SEP + '\\d{1,12}){1,6})(?![0-9])', 'g');
  // 北米: (415) 555-0100・415-555-0100・1-415-555-0100（区切りのあるものだけ。続けて書いた10桁は予約番号と見分けられない）
  var PH_NANP = /(^|[^0-9A-Za-z])((?:1[\s.\-])?(?:\(\d{3}\)\s?|[2-9]\d{2}[\s.\-])\d{3}[\s.\-]\d{4})(?![0-9])/g;
  // + も 0 も見出しもない番号（9123 4567）は、同じ欄（タブで分けたもの。ふつうは行）に電話の言葉があるときだけ伏せる（8〜15桁）
  var PH_CTX = /(\bcall\b|\btext\b|whatsapp|\bmy (?:number|phone)\b|\bphone\b|\bmobile\b|\btel\b|\bsms\b|電話|携帯|連絡|ケータイ)/i;
  var PH_CTX_RUN = new RegExp('(^|[^0-9A-Za-z])(\\+?\\d[\\d\\s\\-‐‑‒–—―−ー]{6,}\\d)(?![0-9])', 'g');
  // 電話の欄の値: 形を問わず、6桁以上の数字の並び
  var PH_RUN = new RegExp('\\+?\\(?\\d[\\d\\s).\\-‐‑‒–—―−ー]*\\d', 'g');
  // 見出しのない電話番号だけの欄: 国の番号（1〜3桁）・空白・番号（6〜12桁）だけが書いてある（Expedia の予約通知の「1 8080000000」。見本 12/6）。
  // 前が予約番号の見出しのとき・番号が日付の形のときは伏せない
  var PH_CC_ALONE = /^(\s*)\+?\d{1,3} {1,2}(\d{6,12})(\s*)$/;
  var DATE_SHAPE = /^\d{4}[\-\/.\s]\d{1,2}[\-\/.\s]\d{1,2}|^\d{1,2}[\-\/.]\d{1,2}[\-\/.]\d{4}|^20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)/;
  var MONTH_BEFORE = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*$/i;
  // 予約番号は伏せない（0 で始まる10桁の予約番号・YK-0000012345）。すぐ前が予約番号の言葉か「英字＋ハイフン」なら、電話番号の形でも残す
  var NUM_BEFORE = /(?:(?:予約|受付|申込|確認|照会|管理|通知|注文)\s?(?:番号|id|no\.?)|通知連番|コード|(?:booking|reservation|confirmation|itinerary|order)\s?(?:no\.?|number|ref|id|code|#)|reference(?:\s?(?:no\.?|number|#))?|voucher(?:\s?(?:no\.?|number|#))?|\bpnr|\bref\.?|\bid)\s*[:#=]?\s*$/i;
  var LETTERS_DASH_BEFORE = /(?:^|[^A-Za-z])([A-Za-z]{1,5})[\-‐‑‒–—―−ー]$/;
  // 郵便番号の形（〒123-4567・〒123−4567・〒123ー4567・〒123 4567）
  var RX_POSTAL = new RegExp('〒\\s?\\d{3}(?:\\s?' + DASH + '\\s?|\\s)?\\d{4}(?![0-9])', 'g');
  // 見出しのない日本の住所（都道府県＋市区町村郡＋番地。要望の欄の「領収書の住所は…」）。部屋の名前・プラン名・日付には当たらない
  var PREF = '北海道|東京都|京都府|大阪府|(?:青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|神奈川|新潟|富山|石川|福井|山梨|長野|岐阜|静岡|愛知|三重|' +
    '滋賀|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄)県';
  var RX_JP_ADDR = new RegExp('(?:' + PREF + ')[^\\s、。,()]{1,20}?[市区町村郡][^\\s、。,()]{0,20}?\\d+(?:\\s?(?:丁目|番地?|号)|(?:' + DASH + '\\d+)+)[^\\s、。,()]*', 'g');
  // メールアドレス（並びの頭からだけ読む。@ のない長い並びでも遅くならない）
  var RX_EMAIL = /(^|[^A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9.\-]{1,253}\.[A-Za-z]{2,24}/g;

  function digitCount(s) { return String(s).replace(/[^0-9]/g, '').length; }

  function numBefore(b) {
    if (NUM_BEFORE.test(b)) return true;
    var m = LETTERS_DASH_BEFORE.exec(b);
    return !!m && !/^(tel|fax|ph|phone|mob|cell)$/i.test(m[1]);
  }

  /** 見出しの言葉の種類。宿の所在地・メールアドレスの欄は null。「住所・電話番号」は住所 */
  function kindOf(word, before) {
    var w = String(word).toLowerCase();
    var k = /^(郵便番号|postal ?code|post ?code|postcode|zip ?code|zipcode|zip)$/.test(w) ? 'postal'
      : /^(住所|所在地|都道府県|お住まい|居住地|自宅|市区町村|番地|street address|home address|billing address|address|street|addr|city|town|state|province|prefecture)$/.test(w) ? 'address' : 'phone';
    var b = String(before || '');
    if (k !== 'phone' && FACILITY.test(b)) return null;
    if (k === 'phone' && /(住所|所在地|address)\s?[・\/&、]\s?[ごお]?$/i.test(b)) return 'address';
    return k;
  }

  /** 見出しの言葉の前の、同じ見出しの中の文字（宿泊代表者・施設・住所・） */
  function phraseBefore(seg, idx) {
    var m = /[^:=|、。,【】\[\]<>「」●■◆◇□\t]*$/.exec(seg.slice(Math.max(0, idx - 10), idx));
    return m ? m[0] : '';
  }

  function aloneKind(seg) {
    var m = RX_JP_ALONE.exec(seg) || RX_EN_ALONE.exec(seg);
    return m ? kindOf(m[2], m[1]) : null;
  }

  /** 欄が見出しに見えるか（見出しだけの欄の次の欄を、値として伏せてよいか） */
  function looksLikeLabel(seg) {
    var t = seg.replace(/^[\s●■◆◇□・*\-<「(《>]+/, '').replace(/[\s:=]+$/, '');
    return !t || OTHER_HEAD.test(seg) || RX_JP_ALONE.test(seg) || RX_EN_ALONE.test(seg) || RX_BARE.test(seg) ||
      /^[\s●■◆◇□・*\-<「(《>]*(?:【[^】]{1,20}】|[^\s:=\d][^\s:=\d]{0,15}\s*[:=])/.test(seg);
  }

  /** 行のうち、見出しのない所を形で伏せる（look は前の文字。予約番号の言葉が前にあるかを見る） */
  function maskShapes(s, look, ctx) {
    if (!/\d/.test(s)) return s;
    function guarded(str, at) { return numBefore((look + str.slice(0, at)).slice(-30)); }
    return s
      .replace(RX_JP_ADDR, '[住所]')
      .replace(PH_INTL, function (m, pre, num, off, str) {
        var d = digitCount(num);
        return d < 8 || d > 15 || /\d{4}-\d{1,2}-\d{1,2}/.test(num) || guarded(str, off + pre.length) ? m : pre + '[電話番号]';
      })
      .replace(PH_INTL00, function (m, pre, num, off, str) {
        var d = digitCount(num);
        return d < 10 || d > 17 || guarded(str, off + pre.length) ? m : pre + '[電話番号]';
      })
      .replace(PH_DOMESTIC, function (m, pre, num, off, str) {
        var d = digitCount(num);
        if (d !== 10 && d !== 11) return m;
        if (guarded(str, off + pre.length) || MONTH_BEFORE.test((look + str.slice(0, off + pre.length)).slice(-12))) return m;
        return pre + '[電話番号]';
      })
      .replace(PH_NANP, function (m, pre, num, off, str) { return guarded(str, off + pre.length) ? m : pre + '[電話番号]'; })
      .replace(ctx ? PH_CTX_RUN : /$^/, function (m, pre, num, off, str) {
        var d = digitCount(num);
        return d < 8 || d > 15 || DATE_SHAPE.test(num) || guarded(str, off + pre.length) ? m : pre + '[電話番号]';
      });
  }

  /** 電話の欄の値: 形で分かる番号のあと、残った6桁以上の数字の並び（日付・予約番号は除く）を伏せる */
  function maskPhoneValue(v, look) {
    var s = maskShapes(v, look, true);
    return s.replace(PH_RUN, function (m, off, str) {
      if (digitCount(m) < 6 || DATE_SHAPE.test(m.replace(/^[+(]+/, '')) || numBefore((look + str.slice(0, off)).slice(-30))) return m;
      return '[電話番号]';
    });
  }

  function maskValueAs(kind, v, look) {
    if (kind === 'phone') return maskPhoneValue(v, look);
    var m = /^(\s*)([\s\S]*?)([\s\/|、,]*)$/.exec(v);
    if (!m[2]) return v;
    return m[1] + (kind === 'postal' ? '[郵便番号]' : '[住所]') + m[3];
  }

  function nextBound(bs, p, end) {
    for (var i = 0; i < bs.length; i++) if (bs[i] >= p) return Math.min(bs[i], end);
    return end;
  }

  /** 見出しのない所（seg の from〜to）を伏せる。〒のあとは次の見出しまでを住所とする */
  function maskFree(seg, from, to, bs, look, ctx) {
    function lb(p) { return (look + seg.slice(0, p)).slice(-30); }
    var out = '', pos = from, m, postalAtEnd = false, tailAddress = false;
    RX_POSTAL.lastIndex = from;
    while ((m = RX_POSTAL.exec(seg)) !== null && m.index + m[0].length <= to) {
      var mEnd = m.index + m[0].length;
      out += maskShapes(seg.slice(pos, m.index), lb(pos), ctx) + '[郵便番号]';
      var tEnd = nextBound(bs, mEnd, to);
      var t = /^(\s*)([\s\S]*?)([\s\/|、,]*)$/.exec(seg.slice(mEnd, tEnd));
      out += t[2] ? t[1] + '[住所]' + t[3] : seg.slice(mEnd, tEnd);
      postalAtEnd = !t[2] && tEnd >= seg.length;
      tailAddress = !!t[2] && tEnd >= seg.length;
      pos = tEnd;
      RX_POSTAL.lastIndex = tEnd;
    }
    if (pos < to) { out += maskShapes(seg.slice(pos, to), lb(pos), ctx); postalAtEnd = false; tailAddress = false; }
    return { text: out, postalAtEnd: postalAtEnd, tailAddress: tailAddress };
  }

  /**
   * 1つの欄（行をタブで分けたもの）を伏せる。
   * 返り値: {text, tail（欄の終わりまで続いた値が住所なら 'address'）, alone（見出しだけの欄ならその種類）, postalAtEnd（〒と番号で終わった）}
   */
  function maskSegment(seg, look, ctx, pendingKind) {
    var alone = pendingKind ? null : aloneKind(seg);
    if (alone) return { text: seg, tail: null, alone: alone, trail: null, postalAtEnd: false };
    var hits = [], m;
    RX_JP_LABEL.lastIndex = 0;
    while ((m = RX_JP_LABEL.exec(seg)) !== null) {
      var k = kindOf(m[1], phraseBefore(seg, m.index));
      if (k) hits.push({ word: m.index, value: m.index + m[0].length, kind: k });
    }
    RX_EN_LABEL.lastIndex = 0;
    while ((m = RX_EN_LABEL.exec(seg)) !== null) {
      var w = m.index + m[1].length;
      var k2 = kindOf(m[3], m[2] + phraseBefore(seg, w));
      if (k2) hits.push({ word: w, value: m.index + m[0].length, kind: k2 });
    }
    RX_MID.lastIndex = 0;
    while ((m = RX_MID.exec(seg)) !== null) {
      var wm = m[1] ? m.index : m[3] ? m.index : m.index + m[5].length;
      var wd = m[1] || m[3] || m[7];
      if (hits.some(function (h) { return wm >= h.word && wm < h.value; })) continue;
      var km = kindOf(wd, m[1] || m[3] ? phraseBefore(seg, wm) : m[6] + phraseBefore(seg, wm));
      if (km) hits.push({ word: wm, value: m.index + m[0].length, kind: km });
    }
    hits.sort(function (a, b) { return a.word - b.word; });
    var bs = hits.map(function (h) { return h.word; });
    var b = pendingKind ? null : RX_BARE.exec(seg) || RX_BARE_WEAK.exec(seg);
    if (b && !(hits.length && hits[0].word < b[0].length)) {
      var kb = kindOf(b[3] || b[5], b[2] || b[4] || '');
      if (kb) { hits.unshift({ word: b[1].length, value: b[0].length, kind: kb }); bs.push(b[1].length); }
    }
    // 見出しだけの欄の次の欄: 欄の頭から次の見出しまでが値（この頭は値の終わりにしない）
    if (pendingKind) hits.unshift({ word: 0, value: 0, kind: pendingKind });
    RX_BOUND.lastIndex = 0;
    while ((m = RX_BOUND.exec(seg)) !== null) bs.push(m[0] === '【' ? m.index : m.index + (m[2] !== undefined ? m[1].length : m[3].length));
    bs.sort(function (x, y) { return x - y; });

    // 電話の見出しがある欄では、電話番号はその値で伏せる。ほかの所の数字（Booking.com ID など）に「電話の言葉があるときの8桁以上」を当てない
    if (hits.some(function (h) { return h.kind === 'phone'; })) ctx = false;
    var out = '', pos = 0, tail = null, postalAtEnd = false;
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      if (h.word < pos) continue;
      out += maskFree(seg, pos, h.value, bs, look, ctx).text;
      var end = nextBound(bs, h.value, seg.length);
      out += maskValueAs(h.kind, seg.slice(h.value, end), (look + seg.slice(0, h.value)).slice(-30));
      pos = end;
      tail = end >= seg.length && h.kind !== 'phone' ? 'address' : null;
    }
    if (pos < seg.length) {
      var f = maskFree(seg, pos, seg.length, bs, look, ctx);
      out += f.text;
      postalAtEnd = f.postalAtEnd;
      if (/\S/.test(seg.slice(pos))) tail = f.tailAddress ? 'address' : null;
    }
    // 欄の終わりの見出し（値が次の欄にある）
    var t1 = RX_JP_TRAIL.exec(seg), t2 = t1 ? null : RX_EN_TRAIL.exec(seg);
    var trail = t1 ? kindOf(t1[1], phraseBefore(seg, t1.index)) : t2 ? kindOf(t2[3], t2[2] + phraseBefore(seg, t2.index + t2[1].length)) : null;
    return { text: out, tail: tail, alone: null, trail: trail, trailSep: !!(t1 ? t1[2] : t2 && t2[4]), postalAtEnd: postalAtEnd };
  }

  /**
   * 住所の続きの行か（「#01-23 Sample Tower」「Singapore 123456」「サンプルビル101号室」）。
   * 数字と文字の両方がある短い行だけ。見出しで始まる行・予約や日付や金額や人数の言葉がある行・1語だけの英数字（TN-252035 のような予約番号かもしれない）は続きにしない
   */
  function isAddrCont(line) {
    var t = line.trim();
    if (!t || t.length > 60 || looksLikeLabel(line)) return false;
    if (!/\d/.test(t) || !/[A-Za-z\u3040-\u30FF\u4E00-\u9FFF]/.test(t) || /^[A-Za-z0-9\-]+$/.test(t)) return false;
    return !/予約|番号|受付|申込|確認|booking|reservation|confirmation|itinerary|reference|\bref\b|\bid\b|\bno\.|check|到着|出発|\d{1,4}[\/年.\-]\d{1,2}[\/月.\-]\d{1,4}|\d{1,2}:\d{2}|\d\s?(?:泊|名|人|室|部屋)|円|jpy|usd|¥|\$|料金|合計|プラン|\bplan\b|price|total/i.test(t);
  }

  /**
   * 本文の中のメールアドレス・電話番号・住所・郵便番号を伏せる（AI に送らない）。お名前と件名は伏せない。
   * - メールアドレス: 形で伏せる
   * - 見出しのある値: 行の中の見出しの言葉（電話・携帯・連絡先・TEL・Phone・Mobile・Contact・FAX／住所・所在地・都道府県・市区町村・Address・City／
   *   郵便番号・Zip）を全部探し、次の見出し（「○○:」「【」）かタブか行の終わりまでを値とする。住所と郵便番号の値は全部、電話の値は6桁以上の数字の並びを伏せる。
   *   見出しと値の区切りは「:」「=」「】」など。欄の頭なら空白1つ・「 - 」・区切りなしでもよい。見出しだけの欄は、次の欄（次の行）を値とする。
   *   住所の値のあとの1〜2行（ビル名・Singapore 123456 など）も住所とする。宿の所在地（施設所在地・Property address）は伏せない
   * - どこでも: 形で分かる電話番号（+ や 00 で始まる海外の番号、0 で始まる国内の番号、区切りのある北米の番号）・〒の郵便番号とそのあとの住所・
   *   見出しのない日本の住所（都道府県＋市区町村＋番地）。電話の言葉がある行では、8桁以上の数字の並びも
   * - 国の番号と番号だけが書いてある欄（「1 8080000000」。Expedia の予約通知）
   * - 予約番号は伏せない（前に予約番号の言葉があるか、YK- のような英字とハイフンに続く番号）。日付・時刻・金額も
   */
  function maskBody(body) {
    var text = YDates.nfkc(body).replace(/\r\n?/g, '\n').replace(RX_EMAIL, '$1[メールアドレス]');
    var lines = text.split('\n'), out = [];
    var pending = null, cont = 0, prev = '';
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var look = prev.slice(-30);
      prev = (prev + line + '\n').slice(-60);
      if (!/\S/.test(line)) { out.push(line); cont = 0; continue; }
      var segs = line.split('\t');
      var single = segs.length === 1;
      if (cont > 0 && single && isAddrCont(line)) {
        out.push(/^\s*/.exec(line)[0] + '[住所]');
        cont--;
        pending = null;
        continue;
      }
      cont = 0;
      // 見出しだけの欄が行の終わりにあったときは、次の行が1つの欄だけのときにその行を値とする（表の次の行の見出しは値にしない）
      if (pending && !single) pending = null;
      var res = [], tail = null, before = look;
      for (var j = 0; j < segs.length; j++) {
        var seg = segs[j];
        var segLook = before.slice(-30);
        before += seg + '\t';
        if (!/\S/.test(seg)) { res.push(seg); continue; }
        var cc = PH_CC_ALONE.exec(seg);
        if (cc && !DATE_SHAPE.test(cc[2]) && !numBefore(segLook)) {
          res.push(cc[1] + '[電話番号]' + cc[3]);
          pending = null;
          tail = null;
          continue;
        }
        var p = pending && !looksLikeLabel(seg) ? pending : null;
        pending = null;
        var r = maskSegment(seg, segLook, PH_CTX.test(seg), p);
        res.push(r.text);
        tail = r.tail;
        pending = r.alone || (r.trail && (r.trailSep || j < segs.length - 1) ? r.trail : null) || (r.postalAtEnd ? 'address' : null);
      }
      out.push(res.join('\t'));
      if (tail === 'address' && !pending) cont = 2;
    }
    return out.join('\n');
  }

  /** HTML だけのメールを、行や表の区切りを残した文字にする。表のます目はタブで区切る（見出しと値を見分けるため） */
  function htmlToText(html) {
    return String(html || '')
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      // <pre> の中の改行は残す
      .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, function (m, inner) { return '<br>' + inner.replace(/\r\n?|\n/g, '<br>') + '<br>'; })
      // HTML の改行と字下げは画面に出ないので、1つの空白にする（全角の空白は残す）。セルのあいだに改行のある表も1行になる
      .replace(/[ \t\r\n\f]+/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h[1-6]|table|thead|tbody|dd|dl|ul|ol|blockquote)>/gi, '\n')
      .replace(/<\/(t[dh]|dt)>/gi, '\t')
      .replace(/<[^>]+>/g, '')
      // 数値の文字参照（&#65306; は「：」、&#x2010; はハイフン）
      .replace(/&#(\d{1,7});/g, function (m, d) { var n = Number(d); return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : m; })
      .replace(/&#x([0-9a-f]{1,6});/gi, function (m, h) { var n = parseInt(h, 16); return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : m; })
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&yen;/g, '¥').replace(/&amp;/g, '&')
      .replace(/ *\t */g, '\t')
      .replace(/[ \t　]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /** getPlainBody が崩れているときは HTML から作り直す */
  function chooseBody(plain, html) {
    var p = String(plain || '').trim();
    if (!html) return p;
    var h = htmlToText(html);
    var pLines = p.split('\n').length, hLines = h.split('\n').length;
    if (p.length < 30 || /\{[^}]*:[^}]*;[^}]*\}/.test(p.slice(0, 800)) || (hLines >= 5 && pLines * 2 < hLines)) return h;
    return p;
  }

  /** 部屋の一覧。ぴったりだけの名前（Booking.com の「ヴィラ」など）は AI に見せない（説明文を変えず、録った答えをそのまま使うため。12/9） */
  function roomListText(rooms) {
    return rooms.map(function (r) {
      var al = (Array.isArray(r.aliases) ? r.aliases : YRooms.splitAliases(r.aliases)).filter(function (a) { return !YRooms.isExactOnly(a); });
      return '- ' + r.id + ': ' + r.name + (al.length ? '（別名: ' + al.join('、') + '）' : '');
    }).join('\n');
  }

  /**
   * 説明文。Studio の試しで通った判断の基準（予約サイトの通知は確定・文章で空きを尋ねるメールは問い合わせ・曜日は照らす）を入れてある。
   * opts: {innName, officialFormIsBooking}
   */
  function buildPrompt(mail, rooms, opts) {
    opts = opts || {};
    var official = opts.officialFormIsBooking === false
      ? '公式サイトの予約フォームからの申し込みは inquiry とする（空きを確かめてから返事をするため）。'
      : '公式サイトの予約フォームからの申し込みも new とする。';
    var body = String(mail.body || '');
    if (body.length > MAX_BODY) body = body.slice(0, MAX_BODY) + '\n（以下省略）';
    return [
      'あなたは宿「' + (opts.innName || '当館') + '」に届いたメールを読む係です。',
      '書いてあることだけを、書いてあるとおりに JSON で返してください。',
      '',
      '決まり:',
      '- 推測で埋めない。書かれていない項目は null（配列は空）にする。',
      '- 年は本文に書かれているときだけ入れる。書かれていなければ null にする（補わない）。',
      '- 泊数や日付の計算はしない。書かれている数字をそのまま返す。',
      '- 変更のメールは「変更後」の内容を返す。日付・泊数・部屋・人数の抜き出し（text）も変更後の行から取り、変更前の行は使わない。',
      '- 泊数の抜き出しは「泊数：1泊」「Nights: 3」のように見出しや単位ごと抜き出す。',
      '- 名前が「text」で終わる項目には、本文の該当部分をそのまま抜き出す（言い換えない・要約しない）。',
      '- 日付は日・月の順か月・日の順か分からない数字だけの書き方（例: 05/03/2027）でも、そのまま月と日を入れ、concerns に「日と月の順番があいまい」と書く。',
      '- 日付のそばに曜日が書いてあれば weekday_text にそのまま入れる。日付と曜日が食い違っていそうなら concerns に書く。',
      '- お客様の電話番号・住所・メールアドレスは返さない。',
      '',
      'メールの種類（kind）:',
      '- new: 予約サイトや予約システムからの新しい予約の通知。同じ予約の通知の再送も new。' + official,
      '- change: 予約の変更の通知。',
      '- cancel: 予約の取り消しの通知。',
      '- inquiry: お客様が文章で空きを尋ねたり、宿泊を相談したりするメール（予約はまだ決まっていない）。',
      '- not_booking: 口コミ・請求・お知らせ・到着前のリマインド・お客様からのメッセージなど、予約の新規・変更・取消ではないもの。',
      '',
      '部屋の一覧（rooms の guess に使う。当たらなければ UNKNOWN）:',
      roomListText(rooms),
      '',
      '--- メール ---',
      '差出人: ' + maskFrom(mail.from),
      '件名: ' + String(mail.subject || ''),
      '本文:',
      body
    ].join('\n');
  }

  function buildRequest(model, promptText, schemaObj, thinkingLevel) {
    return {
      model: model,
      input: promptText,
      response_format: { type: 'text', mime_type: 'application/json', schema: schemaObj },
      generation_config: { thinking_level: thinkingLevel || 'minimal' },
      store: false
    };
  }

  function headers(apiKey) {
    return { 'x-goog-api-key': apiKey, 'Api-Revision': API_REVISION };
  }

  function stripFence(s) {
    var t = String(s || '').trim();
    var m = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
    return m ? m[1] : t;
  }

  /** 返ってきた JSON から生成された文字を取り出す（Interactions API。generateContent の形にも備える） */
  function extractText(obj) {
    var texts = [];
    if (obj && Array.isArray(obj.steps)) {
      obj.steps.forEach(function (st) {
        if (st && st.type === 'model_output' && Array.isArray(st.content)) {
          st.content.forEach(function (c) {
            if (c && c.type === 'text' && typeof c.text === 'string') texts.push(c.text);
          });
        }
      });
    }
    if (!texts.length && obj && Array.isArray(obj.outputs)) {
      obj.outputs.forEach(function (o) {
        if (o && typeof o.text === 'string') texts.push(o.text);
      });
    }
    if (!texts.length && obj && typeof obj.output_text === 'string') texts.push(obj.output_text);
    if (!texts.length && obj && Array.isArray(obj.candidates)) {
      var c0 = obj.candidates[0];
      if (c0 && c0.content && Array.isArray(c0.content.parts)) {
        c0.content.parts.forEach(function (p) { if (p && typeof p.text === 'string' && !p.thought) texts.push(p.text); });
      }
    }
    return texts.join('');
  }

  function usageOf(obj) {
    var u = (obj && obj.usage) || {};
    var g = (obj && obj.usageMetadata) || {};
    return {
      input: u.total_input_tokens || g.promptTokenCount || 0,
      output: u.total_output_tokens || g.candidatesTokenCount || 0,
      thought: u.total_thought_tokens || g.thoughtsTokenCount || 0
    };
  }

  /**
   * HTTP の結果を読み取る。
   * error: balance（前払い残高なし）/ model（モデルがない・終了）/ key（キーの問題）/ rate（混雑）/ server / request / parse / empty
   */
  function parseResponse(code, text) {
    var head = String(text || '').slice(0, 300);
    if (code === 402) return { ok: false, error: 'balance', message: 'AI の前払いの残高がありません（402）', stop: true };
    if (code === 404) return { ok: false, error: 'model', message: 'AI のモデルが見つかりません（404）。設定のモデル名を確かめてください', stop: true };
    if (code === 401 || code === 403) return { ok: false, error: 'key', message: 'AI のキーが使えません（' + code + '）', stop: true };
    if (code === 429) return { ok: false, error: 'rate', message: 'AI が混み合っています（429）', retry: true };
    if (code >= 500) return { ok: false, error: 'server', message: 'AI 側の不調（' + code + '）', retry: true };
    // 400 などは送り方の問題。そのメールだけが原因のこともあるので、ここでは「止まった」とはしない
    // （同じ回にほかのメールでも起きたら、gas_main.js が全体の停止として扱う）
    if (code !== 200) return { ok: false, error: 'request', message: 'AI への送り方の問題（' + code + '）: ' + head };
    var obj;
    try { obj = JSON.parse(text); } catch (e) { return { ok: false, error: 'parse', message: '返事が JSON ではありません', retry: true }; }
    var out = extractText(obj);
    if (!out) return { ok: false, error: 'empty', message: 'AI の返事が空でした', retry: true, usage: usageOf(obj) };
    var data;
    try { data = JSON.parse(stripFence(out)); } catch (e) { return { ok: false, error: 'parse', message: 'AI の答えを JSON として読めません', retry: true, usage: usageOf(obj) }; }
    return { ok: true, data: data, usage: usageOf(obj) };
  }

  function toIntOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = typeof v === 'number' ? v : Number(YDates.nfkc(String(v)).replace(/[,円\s]/g, ''));
    return isFinite(n) ? Math.round(n) : null;
  }
  function toStrOrNull(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).trim();
    return s ? s : null;
  }
  function cleanDate(d) {
    d = d && typeof d === 'object' ? d : {};
    return {
      year: toIntOrNull(d.year), month: toIntOrNull(d.month), day: toIntOrNull(d.day),
      weekday_text: toStrOrNull(d.weekday_text), time: toStrOrNull(d.time), text: toStrOrNull(d.text)
    };
  }

  /** AI の答えの形をそろえる（型が違うものは null に） */
  function sanitize(data, roomIds) {
    data = data && typeof data === 'object' ? data : {};
    var kind = KINDS.indexOf(data.kind) >= 0 ? data.kind : null;
    var rooms = Array.isArray(data.rooms) ? data.rooms : [];
    return {
      kind: kind,
      not_booking_type: toStrOrNull(data.not_booking_type),
      site: toStrOrNull(data.site),
      facility: toStrOrNull(data.facility),
      booking_numbers: (Array.isArray(data.booking_numbers) ? data.booking_numbers : [])
        .map(toStrOrNull).filter(function (s) { return s; }),
      booking_number_text: toStrOrNull(data.booking_number_text),
      guest_name: toStrOrNull(data.guest_name),
      checkin: cleanDate(data.checkin),
      checkout: cleanDate(data.checkout),
      nights: toIntOrNull(data.nights),
      nights_text: toStrOrNull(data.nights_text),
      rooms: rooms.filter(function (r) { return r && typeof r === 'object'; }).map(function (r) {
        return {
          text: toStrOrNull(r.text) || '',
          guess: roomIds.indexOf(r.guess) >= 0 ? r.guess : 'UNKNOWN',
          adults: toIntOrNull(r.adults),
          children: toIntOrNull(r.children)
        };
      }),
      adults: toIntOrNull(data.adults),
      children: toIntOrNull(data.children),
      infants: toIntOrNull(data.infants),
      people_text: toStrOrNull(data.people_text),
      breakfast: ['yes', 'no', 'unknown'].indexOf(data.breakfast) >= 0 ? data.breakfast : 'unknown',
      plan: toStrOrNull(data.plan),
      amount: toIntOrNull(data.amount),
      requests: toStrOrNull(data.requests),
      concerns: (Array.isArray(data.concerns) ? data.concerns : []).map(toStrOrNull).filter(function (s) { return s; })
    };
  }

  return {
    ENDPOINT: ENDPOINT,
    API_REVISION: API_REVISION,
    KINDS: KINDS,
    schema: schema,
    maskFrom: maskFrom,
    maskBody: maskBody,
    htmlToText: htmlToText,
    chooseBody: chooseBody,
    buildPrompt: buildPrompt,
    buildRequest: buildRequest,
    headers: headers,
    extractText: extractText,
    usageOf: usageOf,
    parseResponse: parseResponse,
    sanitize: sanitize
  };
})();
