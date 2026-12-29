/**
 * 電話・FAX・お客様から直接届いたメールの予約を入れる Google フォーム（GAS）。
 * 部屋・泊数・人数・朝食はプルダウンで選ぶ。泊数で選ぶので、チェックアウト日の数え違いが起きない。
 * 「種類」のすぐ下の「受けた方法」（電話・FAX・メール）が台帳の経路になる。選ばなければ電話（11/27〜）。
 * プルダウンにできないお名前・電話番号・メモには、スマホのキーボードのマイクで話して入れられることを説明に書く（11/27〜）。
 * 最後の問いは「宿研を止めましたか？（取消のときは、戻しましたか？）　はい／あとで」。
 * 「あとで」なら、知らせ先（設定シート）にすぐメールで「止めてください」（取消は「戻してください」）と1回知らせる（gas_main.js の sendYadoMails）。
 * あわせて、台帳の「宿研を止めた」（取消は「宿研を戻した」）に✓が付くまで、毎朝の紙・カレンダー・ダッシュボードで知らせる。
 * メモの下・宿研の問いの上に「料金（税込・円）」（12/9）。受けたときの請求額を台帳の「予約時の金額」に入れ、売上の電話などに数える。
 * 空でも送れる（入力の決まりは付けない）。数字で読めない言葉は捨てずに、30字まで台帳に残す（売上では「料金が数字で読めない電話など」に数える）。
 * 「部屋」はチェックで2部屋以上を選べる（12/9。旅行会社の団体を1回で入れるため）。台帳は部屋ごとの行で、予約番号は同じ。
 * 人数と料金は1行目に合計（予約サイトの2部屋の予約と同じ）。大人は40人まで選べる。前の版のフォームの「部屋」（1つ選ぶ形）は、同じ場所にチェックの形を作って入れ替える。
 */
var YForm = (function () {
  var T = {
    kind: '種類', via: '受けた方法', name: 'お名前', phone: '電話番号', checkin: 'チェックイン日', nights: '泊数', room: '部屋',
    adults: '大人', children: '子ども', breakfast: '朝食', time: '到着の予定', memo: 'メモ（要望など）',
    origRoom: '（変更・取消のときだけ）元の部屋', origDate: '（変更・取消のときだけ）元のチェックイン日',
    price: '料金（税込・円）',
    yado: '宿研を止めましたか？（取消のときは、戻しましたか？）'
  };
  var YADO_CHOICES = ['はい', 'あとで'];
  var VIA_CHOICES = ['電話', 'FAX', 'メール'];
  var VIA_HELP = '電話なら選ばなくて大丈夫です';
  var VIA_PREFIX = { '電話': 'TEL', 'FAX': 'FAX', 'メール': 'MAIL' };  // 新規の予約番号の頭
  // 文字の欄の説明（iPhone の標準のキーボード・Gboard のマイク。フォームにボタンは足せないので説明だけ）
  var NAME_HELP = 'キーボードのマイクを押すと、話して入れられます。漢字が違っていてもかまいません（カタカナでも大丈夫です）';
  var VOICE_HELP = 'キーボードのマイクを押すと、話して入れられます';
  var PRICE_HELP = '受けたときの請求額（税込）を数字で。分からなければ空で大丈夫です';
  // 部屋の説明（12/9）。変更は「変更のあとの部屋」、取消は「取り消す部屋」にチェックする
  var ROOM_HELP = '2部屋以上の予約は、全部の部屋にチェックします。人数と料金は全部の部屋の合計です。取消は、取り消す部屋にチェックします';
  var ADULTS_MAX = 40;  // 旅行会社の団体も1回で入れられるように（12/9。前は8まで）
  var PROP_ID = 'FORM_ID';

  function range(a, b) {
    var out = [];
    for (var i = a; i <= b; i++) out.push(String(i));
    return out;
  }

  function roomChoices(rooms) { return rooms.map(function (r) { return r.name; }); }  // 名前だけ（部屋番号は見せない）。前の形「さくら棟（R1）」の回答も roomIdFrom で読める

  function roomIdFrom(v, rooms) {
    var m = /（(R\d+)）\s*$/.exec(String(v || ''));
    if (m) return m[1];
    for (var i = 0; i < rooms.length; i++) if (rooms[i].name === String(v).trim()) return rooms[i].id;
    return '';
  }

  /**
   * 「部屋」の答えを部屋番号の並びにする（12/9）。チェックの形は名前の並び、前の版（1つ選ぶ形）は名前1つで届く。
   * 並びは部屋シートの順（1行目に人数と料金の合計を入れるので、二度押しや変更でも同じ部屋が1行目になるように）。
   * 返り値: {ids: 部屋番号の並び, miss: 部屋シートにない名前の並び}
   */
  function roomIdsFrom(v, rooms) {
    var list = Array.isArray(v) ? v : (v === null || v === undefined || String(v).trim() === '' ? [] : [v]);
    var ids = [], miss = [];
    list.forEach(function (x) {
      var s = String(x === null || x === undefined ? '' : x).trim();
      if (!s) return;
      var id = roomIdFrom(s, rooms);
      if (!id) { if (miss.indexOf(s) < 0) miss.push(s); return; }
      if (ids.indexOf(id) < 0) ids.push(id);
    });
    var at = {};
    rooms.forEach(function (r, i) { at[r.id] = i; });
    ids.sort(function (a, b) { return (at[a] === undefined ? 999 : at[a]) - (at[b] === undefined ? 999 : at[b]); });
    return { ids: ids, miss: miss };
  }

  /** チェックの形の問いか（偽物のフォームなど、形の分からないものは違うとみなす） */
  function isCheckbox(it) {
    try {
      return !!(it && it.getType && typeof FormApp !== 'undefined' && FormApp.ItemType && it.getType() === FormApp.ItemType.CHECKBOX);
    } catch (e) { return false; }
  }

  function addRoomItem(form, rooms) {
    return form.addCheckboxItem().setTitle(T.room).setHelpText(ROOM_HELP).setChoiceValues(roomChoices(rooms)).setRequired(true);
  }

  /**
   * 前の版の「部屋」（1つ選ぶ形）を、同じ場所のチェックの形に入れ替える（12/9）。
   * 先に新しい問いを作って同じ場所に動かし、そのあと前の問いを消す（途中で止まっても、部屋の問いがなくならないように）。
   * 返り値: 知らせの言葉（入れ替えられないフォームでは null。そのときは前の形のまま選択肢だけ直す）
   */
  function roomToCheckbox(form, it, rooms) {
    if (!form.addCheckboxItem || !form.deleteItem) {
      it.asListItem().setChoiceValues(roomChoices(rooms));
      return null;
    }
    var at = it.getIndex ? it.getIndex() : -1;
    var cb = addRoomItem(form, rooms);
    try {
      if (form.moveItem && at >= 0 && cb.getIndex) form.moveItem(cb.getIndex(), at);
      form.deleteItem(it);
    } catch (e) {
      // 前の問いが消せなければ、作った問いを消して前の形に戻す（「部屋」が2つにならないように）。
      // 消すのは場所の番号で（作った問いはチェックの形の物で、deleteItem が受け取る Item そのものではないため）
      try { form.deleteItem(cb.getIndex()); } catch (e2) { /* 戻せなくても次の回で直す（2つあれば前の形を消す） */ }
      try { it.asListItem().setChoiceValues(roomChoices(rooms)); } catch (e3) { /* 選択肢が直せなくても困らない */ }
      return 'フォームの「部屋」を、2部屋以上を選べる形にできませんでした（' + e.message + '）';
    }
    return 'フォームの「部屋」を、2部屋以上をまとめて選べる形にしました';
  }

  function formId() { return PropertiesService.getScriptProperties().getProperty(PROP_ID); }

  function open() {
    var id = formId();
    if (!id) return null;
    try { return FormApp.openById(id); } catch (e) { return null; }
  }

  /** フォームを作る（すでにあればそれを使う） */
  function ensure(ss, rooms, settings) {
    var form = open();
    if (form) {
      syncChoices(form, rooms, settings.innName);
      return { form: form, created: false };
    }
    form = FormApp.create(titleOf(settings.innName));
    form.setDescription(DESC);
    form.setConfirmationMessage(CONFIRM);
    try {
      if (FormApp.EmailCollectionType && form.setEmailCollectionType) form.setEmailCollectionType(FormApp.EmailCollectionType.VERIFIED);
    } catch (e) { /* 使えない環境では誰が送ったかを確かめない */ }
    form.addListItem().setTitle(T.kind).setChoiceValues(['新規', '変更', '取消']).setRequired(true);
    addViaItem(form);
    form.addTextItem().setTitle(T.name).setHelpText(NAME_HELP);
    form.addTextItem().setTitle(T.phone).setHelpText(VOICE_HELP);
    form.addDateItem().setTitle(T.checkin).setRequired(true);
    form.addListItem().setTitle(T.nights).setChoiceValues(range(1, 14));
    addRoomItem(form, rooms);
    form.addListItem().setTitle(T.adults).setChoiceValues(range(1, ADULTS_MAX));
    form.addListItem().setTitle(T.children).setChoiceValues(range(0, 6));
    form.addMultipleChoiceItem().setTitle(T.breakfast).setChoiceValues(['朝食あり', '素泊まり']);
    form.addListItem().setTitle(T.time).setChoiceValues(['14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '未定']);
    form.addListItem().setTitle(T.origRoom).setChoiceValues(['（同じ）'].concat(roomChoices(rooms)));
    form.addDateItem().setTitle(T.origDate);
    form.addParagraphTextItem().setTitle(T.memo).setHelpText(VOICE_HELP);
    addPriceItem(form);
    addYadoItem(form);
    form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
    PropertiesService.getScriptProperties().setProperty(PROP_ID, form.getId());
    return { form: form, created: true };
  }

  var DESC = '電話・FAX・メールで受けた予約を入れます。宿研の在庫も止めてください（取消なら戻してください）。';
  function titleOf(inn) { return '電話・FAX・メールの予約（' + inn + '）'; }
  // 前の版の題名「電話・FAXの予約（…）」も、仕組みが付けた題名として読み替える（11/27 からメールの予約もフォームで入れる）
  var OWN_TITLE = /^電話.?FAX(.?メール)?の予約（/;
  // 送ったあとの文は、答えによって変えられない（「はい」の人にも同じ文が出る）
  var CONFIRM = '受け付けました。宿研を「あとで」にしたときは、担当の方にメールでお知らせしました（取消なら「戻してください」とお知らせしました）。紙で伝えなくても大丈夫です。';
  var HELP = '「あとで」なら、担当の方にすぐメールでお知らせします。止めるまで（戻すまで）毎朝の紙とカレンダーでもお知らせします。日付や部屋の変更では、前の日を戻して新しい日を止めてから「はい」にしてください';

  function addYadoItem(form) {
    return form.addMultipleChoiceItem().setTitle(T.yado).setChoiceValues(YADO_CHOICES).setHelpText(HELP);
  }

  function addViaItem(form) {
    return form.addMultipleChoiceItem().setTitle(T.via).setChoiceValues(VIA_CHOICES).setHelpText(VIA_HELP);
  }

  /** 料金の問い（文字の欄。入力の決まりは付けない。空でも送れる） */
  function addPriceItem(form) {
    return form.addTextItem().setTitle(T.price).setHelpText(PRICE_HELP);
  }

  /** 前の版のフォームに「料金（税込・円）」を足して、メモのすぐ下（メモがなければ宿研の問いのすぐ上）に動かす */
  function addPriceToOld(form) {
    addPriceItem(form);
    if (!form.moveItem) return;
    var items = form.getItems(), last = items.length - 1, to = -1, i;
    for (i = 0; i < last; i++) if (items[i].getTitle() === T.memo) to = i + 1;
    if (to < 0) for (i = 0; i < last; i++) if (items[i].getTitle() === T.yado) { to = i; break; }
    if (to >= 0 && to < last) form.moveItem(last, to);
  }

  /** 前の版のフォームに「受けた方法」を足して、「種類」のすぐ下に動かす */
  function addViaToOld(form) {
    addViaItem(form);
    if (!form.moveItem) return;
    var items = form.getItems(), kindAt = -1;
    for (var i = 0; i < items.length; i++) if (items[i].getTitle() === T.kind) { kindAt = i; break; }
    if (kindAt >= 0 && kindAt + 1 < items.length - 1) form.moveItem(items.length - 1, kindAt + 1);
  }

  /**
   * 部屋の一覧が変わったら、フォームの選択肢も直す。前の版のフォームには、宿研の問いを最後に、「受けた方法」を「種類」の下に、
   * 「料金（税込・円）」をメモの下（宿研の問いの上）に足し、説明を新しい言い方にする。
   * お名前・電話番号・メモの説明（話して入れられます）も、違っていれば入れ直す。
   * 「部屋」が1つ選ぶ形なら、同じ場所のチェックの形（2部屋以上を選べる）に入れ替え、「大人」の選択肢を40人までにする（12/9）。
   * innName を渡したときは、仕組みが付けた形の題名（「電話・FAX・メールの予約（宿の名前）」。前の版の「電話・FAXの予約（…）」も）を、いまの題名と宿の名前に合わせる。
   */
  function syncChoices(form, rooms, innName) {
    var notes = [];
    try {
      if (form.getDescription && form.getDescription() !== DESC) form.setDescription(DESC);
    } catch (e) { notes.push('フォームの説明を直せませんでした: ' + e.message); }
    try {
      if (innName && form.getTitle && form.setTitle) {
        var t0 = String(form.getTitle() || '');
        if (t0 !== titleOf(innName) && OWN_TITLE.test(t0)) {
          form.setTitle(titleOf(innName));
          notes.push('フォームの題名を「' + titleOf(innName) + '」にしました');
        }
      }
    } catch (e) { notes.push('フォームの題名を直せませんでした: ' + e.message); }
    var hasYado = false, hasVia = false, hasPrice = false, oldRoom = null, hasRoomCheck = false;
    form.getItems().forEach(function (it) {
      var t = it.getTitle();
      if (t === T.room) {
        if (isCheckbox(it)) {
          hasRoomCheck = true;
          it.asCheckboxItem().setChoiceValues(roomChoices(rooms));
          try { if (it.getHelpText && it.getHelpText() !== ROOM_HELP) it.setHelpText(ROOM_HELP); } catch (e) { /* 説明が直せなくても困らない */ }
        } else if (!oldRoom) oldRoom = it;  // 1つ選ぶ形（前の版）。並びを回し終えてから入れ替える
      }
      if (t === T.adults) {
        try { it.asListItem().setChoiceValues(range(1, ADULTS_MAX)); } catch (e) { notes.push('フォームの「大人」の選択肢を直せませんでした: ' + e.message); }
      }
      if (t === T.origRoom) it.asListItem().setChoiceValues(['（同じ）'].concat(roomChoices(rooms)));
      if (t === T.via) hasVia = true;
      var voice = t === T.name ? NAME_HELP : (t === T.phone || t === T.memo) ? VOICE_HELP : null;
      if (voice) {
        try { if (it.getHelpText && it.getHelpText() !== voice) it.setHelpText(voice); } catch (e) { /* 説明が直せなくても困らない */ }
      }
      if (t === T.yado) {
        hasYado = true;
        try { if (it.getHelpText && it.getHelpText() !== HELP) it.setHelpText(HELP); } catch (e) { /* 説明が直せなくても困らない */ }
      }
      if (t === T.price) {
        hasPrice = true;
        try { if (it.getHelpText && it.getHelpText() !== PRICE_HELP) it.setHelpText(PRICE_HELP); } catch (e) { /* 説明が直せなくても困らない */ }
      }
    });
    if (oldRoom) {
      try {
        if (hasRoomCheck && form.deleteItem) {
          // チェックの形がもうある（前の回の入れ替えが途中で止まった）なら、前の形を消すだけ（「部屋」を2つにしない）
          form.deleteItem(oldRoom);
          notes.push('フォームの「部屋」の前の形（1つ選ぶ形）を消しました');
        } else {
          var rn = roomToCheckbox(form, oldRoom, rooms);
          if (rn) notes.push(rn);
        }
      } catch (e) { notes.push('フォームの「部屋」を直せませんでした: ' + e.message); }
    }
    if (!hasYado && form.addMultipleChoiceItem) addYadoItem(form);
    if (!hasVia && form.addMultipleChoiceItem) {
      try { addViaToOld(form); notes.push('フォームに「受けた方法」（電話・FAX・メール）の問いを足しました'); } catch (e) { notes.push('フォームに「受けた方法」を足せませんでした: ' + e.message); }
    }
    // 料金は宿研の問いと受けた方法を足したあとに足す（メモの下に動かすので、宿研の問いが先にあるほうが並びが決まる）
    if (!hasPrice && form.addTextItem) {
      try { addPriceToOld(form); notes.push('フォームに「料金（税込・円）」の問いを足しました'); } catch (e) { notes.push('フォームに「料金（税込・円）」を足せませんでした: ' + e.message); }
    }
    try {
      if (form.setConfirmationMessage && (!form.getConfirmationMessage || form.getConfirmationMessage() !== CONFIRM)) form.setConfirmationMessage(CONFIRM);
    } catch (e) { notes.push('フォームの送ったあとの文を直せませんでした: ' + e.message); }
    return notes;
  }

  // ---- 話して入れた電話番号（12/3。iPhone のマイクで番号を話すと「〇 九 〇 〇 …」のような漢数字で入る） ----
  var PHONE_KANJI = '〇一二三四五六七八九';
  // 漢数字の「一」と見分けにくい横棒（ふつうの「-」は、区切りにしか使わないので入れない）
  var PHONE_BAR = 'ー―—–‐−─━';

  /** 日本の電話番号の桁か（携帯・050・0800 は11桁、ほかは10桁） */
  function phoneOk(d) { return /^0[5-9]0\d{8}$/.test(d) || (/^0\d{9}$/.test(d) && !/^0[5-9]0/.test(d)); }

  /**
   * 横棒を「一」か区切りのどちらかに決めた読み方 t（「090-0000-0104」の形）を使ってよいか。ones は「一」と読んだ所（前にある数字の数）。
   * - 区切りがあるなら、3-4-4・0000-22-0104 のような、電話番号の区切り方になっていること（「一」と読んだ所がなければ、区切りが1つだけでもよい）
   * - 区切りが1つもないなら、「一」と読んだ所が区切りの来る場所でないこと（「〇九〇―〇〇〇〇〇〇〇」は、1桁足りない番号かもしれない）
   */
  function phoneShapeOk(t, ones) {
    var g = t.split('-'), d = g.join(''), L = g.map(function (x) { return x.length; }).join('-');
    if (!phoneOk(d)) return false;
    if (g.length === 1) return !ones.some(function (p) { return d.length === 11 ? (p === 3 || p === 7) : (p >= 2 && p <= 6); });
    if (d.length === 10 && L !== '4-3-3' && L !== '6-4' && /^[01]/.test(g[1])) return false;  // 市内の番号は0と1から始まらない（6-4 は、区切りのあとが終わりの4桁）
    if (/^(3-4-4|4-3-4|4-3-3|2-4-4|3-3-4|4-2-4|5-1-4)$/.test(L)) return true;
    return !ones.length && /^(3-8|7-4|2-8|3-7|4-6|5-5|6-4)$/.test(L);
  }

  /**
   * 電話番号の欄を読む。漢数字・丸の記号・「ゼロ」・全角の数字を、ふつうの数字にする。話した区切り（「の」・横棒）は「-」にする。
   * 横棒は「一」かもしれないので、電話番号の桁と区切り方に合う読み方が1つに決まるときだけ直す。
   * 決まらないとき・知らない字が混ざるときは、入れたまま残す（もっともらしい違う番号にしない）
   */
  function readPhone(v) {
    var raw = String(v === null || v === undefined ? '' : v).trim();
    var s = YDates.nfkc(raw), bar = new RegExp('[' + PHONE_BAR + ']', 'g');
    if (/^[\d+\-().\s]*$/.test(s.replace(bar, '-'))) return s.replace(bar, '-');  // もう数字だけ（全角と横棒だけそろえる）
    s = s.replace(/[○◯⭕零]|ゼロ|ぜろ|マル|まる/g, '〇').replace(/ニ/g, '二').replace(/ハ(?!イフン)/g, '八')
      .replace(/[〇一二三四五六七八九]/g, function (c) { return String(PHONE_KANJI.indexOf(c)); })
      .replace(/[\s\uFE0E\uFE0F\u200B\u200D]+/g, '').replace(/ハイフン|マイナス|[のノ、。,.()]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!/^\+?\d/.test(s) || s.replace(bar, '').replace(/^\+/, '').replace(/[\d\-]/g, '')) return raw;
    var bars = (s.match(bar) || []).length;
    if (!bars) return s.charAt(0) !== '+' && s.replace(/-/g, '').length > 11 ? raw : s;
    if (bars > 5) return raw;
    var found = [];
    for (var m = 0; m < (1 << bars); m++) {
      var t = '', n = 0, digits = 0, ones = [];
      for (var i = 0; i < s.length; i++) {
        var c = s.charAt(i);
        if (PHONE_BAR.indexOf(c) >= 0) {
          if (m & (1 << n)) { ones.push(digits); c = '1'; } else c = '-';
          n++;
        }
        if (c !== '-') digits++;
        t += c;
      }
      if (phoneShapeOk(t, ones) && found.indexOf(t) < 0) found.push(t);
    }
    return found.length === 1 ? found[0] : raw;
  }

  /** 回答を読む（質問の題名で読む） */
  function parse(response, rooms) {
    var p = { responseId: response.getId(), email: '' };
    try { p.email = String(response.getRespondentEmail() || '').toLowerCase(); } catch (e) { p.email = ''; }
    response.getItemResponses().forEach(function (ir) {
      var t = ir.getItem().getTitle();
      var v = ir.getResponse();
      if (t === T.kind) p.kind = v;
      else if (t === T.via) p.via = VIA_CHOICES.indexOf(String(v || '').trim()) >= 0 ? String(v).trim() : '';
      // 音声入力で「シマダ様」と話すと「様」まで入り、紙で「シマダ 様様」になっていた（仮想試験運用 11/28）
      else if (t === T.name) p.name = String(v || '').trim().replace(/[\s　]*(様|さま)$/, '').trim() || String(v || '').trim();
      else if (t === T.phone) p.phone = readPhone(v);
      else if (t === T.checkin) p.checkin = String(v || '');
      else if (t === T.nights) p.nights = Number(v) || null;
      else if (t === T.room) {
        // チェックの形は名前の並び、前の版は名前1つ（12/9）。roomId は1つ目（前のテストと呼び出しのため）
        var rs = roomIdsFrom(v, rooms);
        p.roomIds = rs.ids;
        p.roomMiss = rs.miss;
        p.roomId = rs.ids[0] || '';
      }
      else if (t === T.adults) p.adults = Number(v);
      else if (t === T.children) p.children = Number(v);
      else if (t === T.breakfast) p.breakfast = v === '朝食あり' ? 'あり' : v === '素泊まり' ? 'なし' : '?';
      else if (t === T.time) p.time = v === '未定' ? '' : String(v || '');
      else if (t === T.memo) p.memo = String(v || '').trim();
      else if (t === T.origRoom) p.origRoomId = v === '（同じ）' ? '' : roomIdFrom(v, rooms);
      else if (t === T.origDate) p.origDate = String(v || '');
      else if (t === T.price) p.price = v === null || v === undefined ? '' : String(v).trim();
      else if (t === T.yado) p.yado = YADO_CHOICES.indexOf(String(v || '').trim()) >= 0 ? String(v).trim() : '';
    });
    return p;
  }

  /**
   * 料金の欄を台帳の金額にする（12/9）。空は null（変更では前の額のまま）。「12,000円」「１２０００」「0」は数にする（YSales.yen）。
   * 数字で読めない言葉は捨てずに30字まで文字のまま返す（売上の「料金が数字で読めない電話など」に数えるため）。
   * 【要確認】から✓で登録したときも同じ扱いにするため、中身は YSales.priceOf に置いた（12/9 夜）
   */
  function priceOf(v) {
    return YSales.priceOf(v);
  }

  /** 回答を予約の形にする */
  function toBooking(p, stamp) {
    var kind = p.kind === '取消' ? 'cancel' : p.kind === '変更' ? 'change' : 'new';
    var nights = p.nights || null;
    var checkout = YDates.isYmd(p.checkin) && nights ? YDates.addDays(p.checkin, nights) : null;
    var via = VIA_CHOICES.indexOf(p.via) >= 0 ? p.via : '電話';  // 選ばなければ電話
    return {
      kind: kind,
      site: via,
      guest: p.name || '',
      numbers: kind === 'new' ? [VIA_PREFIX[via] + '-' + stamp] : [],
      checkin: YDates.isYmd(p.checkin) ? p.checkin : null,
      checkinTime: YDates.normalizeTime(p.time) || '',
      timeDefaulted: !p.time,
      checkout: checkout,
      nights: nights,
      rooms: (p.roomIds || (p.roomId ? [p.roomId] : [])).map(function (id) { return { id: id, text: id, adults: null, children: null }; }),
      adults: isFinite(p.adults) ? p.adults : null,
      children: isFinite(p.children) ? p.children : null,
      breakfast: p.breakfast || '?',
      plan: p.breakfast === 'あり' ? '朝食あり' : p.breakfast === 'なし' ? '素泊まり' : '',
      amount: priceOf(p.price),
      requests: p.memo || '',
      phone: p.phone || '',
      yado: p.yado || '',
      flags: []
    };
  }

  return { T: T, VIA_CHOICES: VIA_CHOICES, NAME_HELP: NAME_HELP, VOICE_HELP: VOICE_HELP, PRICE_HELP: PRICE_HELP, ROOM_HELP: ROOM_HELP, ADULTS_MAX: ADULTS_MAX, CONFIRM: CONFIRM, HELP: HELP, formId: formId, ensure: ensure, open: open, syncChoices: syncChoices, readPhone: readPhone, parse: parse, toBooking: toBooking, priceOf: priceOf, roomIdFrom: roomIdFrom, roomIdsFrom: roomIdsFrom };
})();
