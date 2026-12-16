/* brain.js — 小伴的「脑子」
   分三层：
   1. 理解层：意图 / 情绪 / 强度 / 可复述的片段
   2. 回应层：本地引擎（有会话记忆、不重复、先接情绪）
   3. 模型层：填了 API Base + Key + 模型名，就走真实大模型，失败自动降级
*/

window.Brain = (function () {

  /* ============================================================
     工具
     ============================================================ */

  function hash(str) {
    let h = 5381;
    const s = String(str);
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function len(s) {
    return Array.from(String(s || '')).length;
  }

  function clean(t) {
    return String(t || '')
      .replace(/\s+/g, ' ')
      .replace(/^[，。、！？…\s]+/, '')
      .trim();
  }

  // 轮转取样：同一轮会话内不会连着用同一句
  function rotate(list, cursor, salt) {
    if (!list || !list.length) return '';
    const i = (Math.abs(cursor + hash(String(salt))) % list.length);
    return list[i];
  }

  /* ============================================================
     一、理解层
     ============================================================ */

  const CRISIS_RE = /(自杀|自残|自伤|割腕|跳楼|上吊|吞药|不想活|活不下去|活着没意思|活着没意义|结束(自己的)?生命|了结自己|想死(?!你)|想去死|不如死)/;

  function isCrisis(text) {
    return CRISIS_RE.test(String(text || ''));
  }

  const EMOTIONS = [
    {
      key: 'tired',
      re: /(累|疲惫|困死|熬夜|熬了|熬到|没力气|撑不住|扛不住|好困|倦|睡过去|犯困|打瞌睡|没睡够|睡不够)/
    },
    {
      key: 'wronged',
      re: /(委屈|心酸|不被理解|被说|被骂|冤枉|背锅|凭什么是我)/
    },
    {
      key: 'sad',
      re: /(难过|想哭|哭了|失落|沮丧|难受|低落|伤心|不好受)/
    },
    {
      key: 'angry',
      re: /(生气|好气|气死|气得|气到|烦死|讨厌|火大|吵架|吵了|不公平|凭什么|恶心|窝火)/
    },
    {
      key: 'anxious',
      re: /(焦虑|紧张|慌|害怕|担心|压力|睡不着|失眠|来不及|怕做不好|心慌|悬着)/
    },
    {
      key: 'lonely',
      re: /(孤独|一个人|没人|寂寞|空落落|没人懂|没人问|孤零零|没有人)/
    },
    {
      key: 'numb',
      re: /(没意思|无聊|麻木|提不起劲|摆烂|就这样吧|无所谓|空的)/
    },
    {
      key: 'guilty',
      re: /(自责|怪我|我的错|都因为我|我是不是太|后悔|对不起)/
    }
  ];

  const POSITIVE_RE = /(开心|高兴|顺利|搞定|弄好|弄完|修好|修完|做完|写完|搞完|完成|通过|成功|喜欢|好吃|舒服|放松|爽|夸|惊喜|期待|升职|加薪|赢了|解决|不错|挺好|有意思|提前走|过了|中了)/;
  const NEGATIVE_RE = /(累|烦|难受|委屈|焦虑|压力|失眠|哭|崩溃|孤独|没意思|不想|失败|吵|气|怕|慌|加班|被骂|来得及|来不及|后悔|疼|痛|较劲|折腾|挨批)/;
  const INTENSE_RE = /(特别|非常|超级|太|真的|巨|贼|爆|死了|要命|受不了|快疯|压根|完全)/;

  const GREET_RE = /^(你好|您好|在吗|在不在|哈喽|hello|hi|嗨|早|早上好|晚上好|午安|晚安)/i;
  const BYE_RE = /^(我?先这样|我?先这么着|不聊了|拜拜|再见|我睡了|我先睡|睡了|去睡了|不说了|回头聊|下次聊|走了|拜)/;
  const THANKS_RE = /(谢谢|谢了|感谢|辛苦了)/;
  const PRAISE_RE = /(你真好|你好懂|你懂我|你真会|喜欢你|有你真好|你好贴心)/;
  const SELF_RE = /(你是(不是)?(AI|机器人|真人)|你有(没有)?感情|你叫什么|你是什么|你是人吗)/;
  const SELFDOUBT_RE = /(我很没用|我没用|我很废|我太废|我很烦|我是不是很烦|我是不是很(差|糟|没用|烦)|我太差|我不行|我很失败|我配不上|我不值得|我是不是太差|特别没用|真没用|什么都做不好)/;
  const ADVICE_RE = /(怎么办|咋办|该不该|要不要|你说我|给我个建议|帮我决定|怎么选)/;
  const ASK_RE = /(为什么|怎么会|怎么才|是不是|能不能|会不会|可不可以|值不值|对不对|有没有)/;

  /* 隐性情抱怨：句子里没有「累/烦/委屈」，但话语本身在抱怨。
     线索分强弱——强线索单个就够，弱线索要两个以上。 */
  const CUE_STRONG = /(凭什么|至于吗|有完没完|没完没了|搞什么|真是服了|服了|无语|破烂|破事|难吃|又改|再改|改一版|重做|返工|催|还得|不得不|非要|被要求|讲了几遍|说了几遍|好几遍|[一二三四五六七八九十两\d]+遍|才到家|才下班|才吃上|才睡|就关了|就不管了|没回)/;
  const CUE_WEAK = /(又|一直|总是|老是|天天|每天|反复|不想|懒得|没心情|算了|随便|无所谓|结果|说好|明明|最后一个|终于|感冒|头疼|胃疼|吃不下|没胃口|一件事都没|没做成|白忙|还没吃|还没睡|刚到家|看了一眼)/;

  function cueScore(text) {
    const s = String(text || '');
    const strong = s.match(new RegExp(CUE_STRONG.source, 'g')) || [];
    const weak = s.match(new RegExp(CUE_WEAK.source, 'g')) || [];
    return strong.length * 2 + weak.length;
  }

  function guessTopic(text) {
    const s = String(text || '');
    if (/(妈|爸|父母|家里|亲戚|催婚|相亲|结婚|婆婆|丈母娘)/.test(s)) return 'family';
    if (/(工作|公司|领导|老板|客户|需求|加班|项目|报表|会议|开会|同事|方案|上班|下班|打卡|考核)/.test(s)) return 'work';
    if (/(他|她|对象|男朋友|女朋友|老公|老婆|朋友|室友|同学)/.test(s)) return 'people';
    return 'generic';
  }
  const ACK_RE = /^(嗯+|哦+|喔|好|好的|行|是|对|知道了|收到|哈哈+|呵)[。！？…\s]*$/;

  function detectEmotion(text) {
    const s = String(text || '');
    for (let i = 0; i < EMOTIONS.length; i++) {
      if (EMOTIONS[i].re.test(s)) return EMOTIONS[i].key;
    }
    return null;
  }

  function detectIntensity(text) {
    return INTENSE_RE.test(String(text || '')) ? 2 : 1;
  }

  /* 把用户话里最有内容的一个分句摘出来，用于「回声」
     复述对方自己的词，是最省力的共情 */
  function fragment(text) {
    const parts = String(text || '')
      .split(/[，,。！？!?；;\n]/)
      .map(function (s) { return clean(s); })
      .filter(function (s) { return len(s) >= 4 && len(s) <= 16; });

    if (!parts.length) return '';

    // 优先取含动词/事件感的那个分句，跳过纯情绪词
    const good = parts.filter(function (s) {
      return !/^(好累|累死|烦死|无语|还行|不知道|没什么|就这样)$/.test(s);
    });
    const pool = good.length ? good : parts;
    return pool.sort(function (a, b) { return len(b) - len(a); })[0] || '';
  }

  function detectIntent(text, emotion) {
    const s = String(text || '').trim();

    if (CRISIS_RE.test(s)) return 'crisis';
    if (!s) return 'empty';
    if (ACK_RE.test(s)) return 'ack';
    if (BYE_RE.test(s)) return 'farewell';
    if (GREET_RE.test(s) && len(s) <= 8) return 'greeting';
    if (SELF_RE.test(s)) return 'aboutSelf';
    if (THANKS_RE.test(s) && len(s) <= 12) return 'thanks';
    if (PRAISE_RE.test(s) && len(s) <= 16) return 'praise';
    if (SELFDOUBT_RE.test(s)) return 'selfDoubt';
    if (emotion) return 'vent';
    if (ADVICE_RE.test(s)) return 'advice';
    if (cueScore(s) >= 2 && !POSITIVE_RE.test(s)) return 'grumble';
    if (POSITIVE_RE.test(s)) return 'positive';
    if (/[？?]\s*$/.test(s) || /(吗|呢|么)\s*$/.test(s) || ASK_RE.test(s)) return 'question';
    return 'share';
  }

  function deriveState(history) {
    const users = (history || []).filter(function (m) { return m.speaker === 'user'; });
    const cursor = users.length;
    const last = users[users.length - 1];
    const prev = users[users.length - 2];

    const lastEmotion = last ? detectEmotion(last.text) : null;
    const prevEmotion = prev ? detectEmotion(prev.text) : null;

    return {
      cursor: cursor,
      lastEmotion: lastEmotion,
      prevEmotion: prevEmotion,
      streak: lastEmotion && lastEmotion === prevEmotion ? 2 : 1
    };
  }

  /* ============================================================
     二、本地回应引擎
     ============================================================ */

  const PACK = {
    tired: {
      reflect: [
        '「{q}」——光是说出来就挺费劲的吧。',
        '听着就是被抽空了。',
        '这种累不是睡一觉就能好的那种。'
      ],
      hold: [
        '今天先别对自己有要求了，能撑到现在已经够意思。',
        '累到这个份上，判断力是会下降的，别在这时候下定论。'
      ],
      reframe: [
        '累的时候人容易觉得自己什么都没做好，其实只是电量低了。',
        '不是你不行，是今天排得太满。'
      ],
      action: [
        '去倒杯热水，喝完再回来说一句，就一句。',
        '站起来走两步，走到窗边看一眼外面，两分钟。'
      ],
      ask: [
        '是身体累，还是那种心里也提不起劲的累？',
        '今天是从什么时候开始撑不住的？'
      ]
    },
    wronged: {
      reflect: [
        '「{q}」——这个是真憋屈。',
        '被这么对待，委屈是应该的。',
        '这种事最伤人的地方，是让你觉得自己不被当回事。'
      ],
      hold: [
        '这时候谁跟你说「别往心里去」，都是站着说话。',
        '你不用急着表现得没事。'
      ],
      reframe: [
        '被说的是那件事，不是你这个人。',
        '很多时候不是你做错了，是刚好你站在那个位置上。'
      ],
      action: [
        '先把刚才那段写下来一行，写完就合上手机。',
        '先别回任何消息，洗把脸再决定。'
      ],
      ask: [
        '当时最让你难受的是哪一句？',
        '这事儿有人站你这边吗？'
      ]
    },
    sad: {
      reflect: [
        '「{q}」——听着就有点堵。',
        '嗯，这个不好受。',
        '这种低落是慢慢渗上来的那种。'
      ],
      hold: [
        '不用急着好起来，难受就先难受一会儿。',
        '我在这儿，你不用说得有条理。'
      ],
      reframe: [
        '情绪不是问题，它只是在告诉你哪里需要被照顾。',
        '今天低，不代表一直低。'
      ],
      action: [
        '找件最没负担的小事做，比如洗个热水澡。',
        '给一个你信得过的人发一句「今天有点难」，不用解释。'
      ],
      ask: [
        '是发生了什么事，还是没什么原因就是低？',
        '这种感觉持续几天了？'
      ]
    },
    angry: {
      reflect: [
        '「{q}」——换我我也上火。',
        '这事儿确实让人窝火。',
        '气是正常的，别先怪自己。'
      ],
      hold: [
        '在气头上做的判断，通常比事情本身更伤人。',
        '先别急着讲道理，气没消之前讲不通。'
      ],
      reframe: [
        '气的是那件事，不是你自己。',
        '你气的可能是「怎么可以这样」，不是「我怎么办」。'
      ],
      action: [
        '最想骂的那句打出来，别发，然后删掉。',
        '去洗把脸，回来再说。'
      ],
      ask: [
        '最让你炸的是哪一下？',
        '这事你打算怎么处理？'
      ]
    },
    anxious: {
      reflect: [
        '「{q}」——心里悬着最难熬。',
        '这种等着的滋味，比结果本身还磨人。',
        '慌起来的时候，脑子是停不下来的。'
      ],
      hold: [
        '先别解决问题，先把呼吸放慢一点。',
        '你担心的那些，有一半还没发生。'
      ],
      reframe: [
        '把「还没做」和「做不好」分开看，会轻一点。',
        '焦虑往往是因为你在乎，不是因为你不行。'
      ],
      action: [
        '只挑一件五分钟能做完的，先做完它。',
        '把最坏的情况写一行，写完你会发现它有边界。'
      ],
      ask: [
        '最坏能坏到哪一步？',
        '这件事里，哪些是你能控制的？'
      ]
    },
    lonely: {
      reflect: [
        '「{q}」——一个人的时候，声音会变得特别大。',
        '那种空落落的感觉我懂。',
        '不是没人，是没人在那个点上。'
      ],
      hold: [
        '想被陪着，不是什么过分的要求。',
        '不用非得有事才找人说话。'
      ],
      reframe: [
        '孤独不等于你不好相处，只是刚好这段时间对不上。',
        '需要人陪，是正常配置，不是缺陷。'
      ],
      action: [
        '今天给一个人发条消息，不用有事，就说在干嘛。',
        '我在这儿，你随便说点什么都行。'
      ],
      ask: [
        '今天有没有哪一刻，你其实想跟谁说句话？',
        '是想有人听，还是想有人在？'
      ]
    },
    numb: {
      reflect: [
        '「{q}」——连「想说点什么」都费劲。',
        '这种淡淡的没意思，挺磨人的。',
        '不是难过，是没感觉，这个更难说清楚。'
      ],
      hold: [
        '什么都不想做，也是一种需要休息的信号。',
        '先别逼自己「找回热情」。'
      ],
      reframe: [
        '不是你对生活没兴趣了，是最近消耗得有点多。',
        '麻木通常是身体在替你踩刹车。'
      ],
      action: [
        '今天别安排了，找件最没负担的小事，比如吃口甜的。',
        '换条路回家，就这一件事。'
      ],
      ask: [
        '上一次觉得有意思，是什么时候？',
        '最近有什么事是你以前会在意、现在懒得在意的？'
      ]
    },
    guilty: {
      reflect: [
        '「{q}」——你已经在怪自己了。',
        '这事儿你揽得有点多。',
        '自责的人，通常是最先受伤的那个。'
      ],
      hold: [
        '一件事没做好，不等于你这个人有问题。',
        '你已经比大多数人认真了，别再往下压。'
      ],
      reframe: [
        '把「我搞砸了」换成「这件事我没做好」，范围会小很多。',
        '会自责，说明你在乎，不是说明你差。'
      ],
      action: [
        '把你能负责的部分写下来，其余的划掉。',
        '先跟一个人说「这事我有点过不去」，不用求安慰。'
      ],
      ask: [
        '这件事里，真正属于你的那部分有多大？',
        '如果换成朋友做错了同样的事，你会怎么说他？'
      ]
    }
  };

  const POSITIVE_PACK = {
    reflect: [
      '「{q}」——这个可以记一笔。',
      '这事儿成了，替你高兴一下。',
      '听着就挺顺的。'
    ],
    extend: [
      '这一步是你自己啃下来的，不是运气。',
      '当时心里是不是偷偷得意了一下？',
      '这种时候值得多高兴一会儿，别急着翻篇。'
    ]
  };

  const EMPTY_PACK = [
    '我听着呢。',
    '继续说，我不急。',
    '嗯。'
  ];

  const ACK_PACK = [
    '嗯。那你现在心里是什么感觉？',
    '好。还有呢？',
    '嗯，我在。'
  ];

  const ABOUT_SELF = [
    '我是照着你说的这些在回应，不是真人。但你讲过的事，我确实记着。',
    '不是真人，也不会假装是。不过你说话的时候，我是认真在听。'
  ];

  const THANKS_PACK = [
    '不用谢。你今天愿意说出来，这一步是你自己走的。',
    '嗯。其实我也没做什么，就是在这儿。'
  ];

  const PRAISE_PACK = [
    '被你这么一说，我有点飘。不过你说的我都记着。',
    '那就好。你也别光夸我，说说你自己。'
  ];

  const SELFDOUBT_PACK = [
    '不会。你今天撑下来的这些事，跟「没用」两个字不沾边。',
    '我不这么想。会为这种事难受的人，通常都是还在认真过的人。',
    '你要真没用，就不会因为一句评价反复想这么久。'
  ];

  const MIXED_PACK = [
    '先较劲，后搞定——这种反转最舒服。',
    '听着是折腾了半天，最后赢了。',
    '绕了一圈还是被你弄成了，这个不容易。'
  ];

  const ADVICE_PACK = [
    ['这个我不敢替你定。', '如果不用考虑别人怎么想，你更想选哪个？'],
    ['换我也会卡在这儿。', '你更怕的是选错，还是错过？'],
    ['不管选哪个，都不是终局，先别把它想成一辈子。', '哪一边让你更睡得着？']
  ];

  /* 隐性情抱怨：先承认「不顺」，不硬贴情绪标签 */
  const GRUMBLE_PACK = {
    family: [
      '被家里这么推着，谁都会想闭嘴。',
      '这种关心裹着压力，接起来更累。',
      '你不想解释，不是不孝，是真的解释不动了。'
    ],
    work: [
      '活儿一件接一件的时候，人是会麻的。',
      '不是做不完，是永远没有「做完了」那一刻。',
      '被安排得满满的时候，很难有心思说今天挺好。'
    ],
    people: [
      '讲不通的人最耗神。',
      '说几遍还没被听进去，是挺无力的。',
      '你不是想赢，是想被当回事。'
    ],
    generic: [
      '听着就不太顺。',
      '这种事不炸，但一直在磨。',
      '嗯，这种不上不下的最累人。'
    ]
  };

  const GRUMBLE_ASK = [
    '是你不想应付，还是不知道怎么应付？',
    '这里头最耗你的是哪一段？',
    '以前也这样吗？'
  ];

  const CRISIS_REPLY =
    '我先停一下，这句我不想当成普通聊天带过去。' +
    '现在先做一件事：联系一个能立刻到你身边的人，或者拨 12356（心理援助热线）。' +
    '如果你已经有具体的打算，请直接打 120。' +
    '我在这儿，但我们先保证你是安全的。';

  function fill(tpl, data) {
    return String(tpl)
      .replace(/\{q\}/g, data.q || '这事')
      .replace(/\{topic\}/g, data.topic || '这个');
  }

  function replyLocal(text, ctx) {
    const c = ctx || {};
    const raw = clean(text);
    const st = deriveState(c.history || []);
    const emotion = detectEmotion(raw);
    const intent = detectIntent(raw, emotion);
    const intensity = detectIntensity(raw);

    // 只有「陈述式」的话才值得复述，问句复述会很奇怪
    const askish = /[？?]\s*$/.test(raw) || /(吗|呢|么)\s*$/.test(raw);
    const quotable = !askish &&
      ['vent', 'positive', 'share', 'grumble'].indexOf(intent) >= 0;
    const q = quotable ? fragment(raw) : '';

    const cursor = st.cursor;

    const data = { q: q, topic: q };

    if (intent === 'crisis') {
      return { text: CRISIS_REPLY, mode: 'crisis', asked: false };
    }

    if (intent === 'empty' || intent === 'ack') {
      return { text: rotate(ACK_PACK, cursor, 'ack'), mode: 'normal', asked: true };
    }

    if (intent === 'farewell') {
      return { text: '好，那先到这儿。今天这些我给你记下来了，明天见。', mode: 'normal', asked: false };
    }

    if (intent === 'aboutSelf') {
      return { text: rotate(ABOUT_SELF, cursor, 'self'), mode: 'normal', asked: false };
    }

    if (intent === 'thanks') {
      return { text: rotate(THANKS_PACK, cursor, 'thx'), mode: 'normal', asked: false };
    }

    if (intent === 'praise') {
      return { text: rotate(PRAISE_PACK, cursor, 'praise'), mode: 'normal', asked: true };
    }

    if (intent === 'selfDoubt') {
      return {
        text: rotate(SELFDOUBT_PACK, cursor, 'doubt'),
        mode: 'support',
        asked: false
      };
    }

    if (intent === 'greeting') {
      return {
        text: q ? '在的。' : '在。今天怎么样？',
        mode: 'normal',
        asked: true
      };
    }

    // 连续两轮同一种负面情绪：不再换角度，只陪着
    if (intent === 'vent' && st.streak >= 2) {
      return {
        text: [
          '我在。',
          '这事还没过去，对吧。',
          '先不用想怎么办，就待一会儿也行。'
        ].join(''),
        mode: 'support',
        asked: false
      };
    }

    if (intent === 'vent' && PACK[emotion]) {
      const p = PACK[emotion];
      const seeking = ADVICE_RE.test(raw);
      const parts = [];
      parts.push(fill(rotate(p.reflect, cursor, 'r'), data));
      parts.push(rotate(p.hold, cursor, 'h'));

      // 强度高或用户明确要建议时才给动作，否则容易像说教
      if (intensity >= 2 || seeking) {
        parts.push(rotate(p.action, cursor, 'a'));
      } else if (!c.lastAiAsked && cursor % 2 === 0) {
        parts.push(rotate(p.ask, cursor, 'q'));
      } else {
        parts.push(rotate(p.reframe, cursor, 'f'));
      }

      const asked = /[？?]/.test(parts.join(''));
      return { text: parts.join(''), mode: 'support', asked: asked };
    }

    if (intent === 'advice') {
      const set = ADVICE_PACK[cursor % ADVICE_PACK.length];
      return {
        text: set.join(''),
        mode: 'normal',
        asked: /[？?]/.test(set.join(''))
      };
    }

    if (intent === 'positive') {
      const mixed = NEGATIVE_RE.test(raw);
      const parts = [];
      parts.push(mixed
        ? rotate(MIXED_PACK, cursor, 'mx')
        : fill(rotate(POSITIVE_PACK.reflect, cursor, 'p'), data));
      parts.push(rotate(POSITIVE_PACK.extend, cursor, 'e'));
      return { text: parts.join(''), mode: 'normal', asked: /[？?]/.test(parts.join('')) };
    }

    if (intent === 'question') {
      return {
        text: [
          '这个我还真不敢乱说。',
          '不过我好奇，你自己更希望是哪种？'
        ].join(''),
        mode: 'normal',
        asked: true
      };
    }

    // 隐含抱怨：句子里没有情绪词，但确实在抱怨
    if (intent === 'grumble') {
      const topic = guessTopic(raw);
      const pool = GRUMBLE_PACK[topic] || GRUMBLE_PACK.generic;
      const parts = [];
      parts.push(len(q) >= 6 ? '「' + q + '」。' : '嗯。');
      parts.push(rotate(pool, cursor, topic));
      if (!c.lastAiAsked && cursor % 2 === 0) {
        parts.push(rotate(GRUMBLE_ASK, cursor, 'ga'));
      }
      const joined = parts.join('');
      return { text: joined, mode: 'support', asked: /[？?]/.test(joined) };
    }

    // 普通分享：先复述，再按语气选收尾，别拿一句「不轻松」套所有事
    const parts = [];
    parts.push(len(q) >= 6 ? '「' + q + '」。' : rotate(EMPTY_PACK, cursor, 'n'));

    if (POSITIVE_RE.test(raw)) {
      parts.push(rotate([
        '听着还不错。',
        '这种小事其实挺顶用的。',
        '一天里有个这样的段落，就还行。'
      ], cursor, 'p1'));
    } else if (NEGATIVE_RE.test(raw)) {
      parts.push(rotate([
        '听着不算轻松。',
        '这种事说出来轻，过着不轻。',
        '嗯，感觉今天有点磨人。'
      ], cursor, 'r1'));
    } else {
      parts.push(rotate([
        '这个我记下了。',
        '原来今天是这样过的。',
        '这样啊，我记一下。'
      ], cursor, 'g1'));
    }

    if (!c.lastAiAsked && cursor % 2 === 1) {
      parts.push(rotate([
        '那会儿你心里在想什么？',
        '这事儿最耗人的是哪一步？',
        '身边的人知道吗？'
      ], cursor, 'n3'));
    }

    return { text: parts.join(''), mode: 'normal', asked: /[？?]/.test(parts.join('')) };
  }

  /* ============================================================
     三、开场白
     ============================================================ */

  function opening(ctx) {
    const c = ctx || {};

    if (c.daysSince >= 3) {
      return rotate([
        '好几天没见咯，最近忙啥呢？',
        '好久没听到你声音了，还好吗？'
      ], c.daysSince, 'gap');
    }
    if (c.daysSince === 2) {
      return '两天没见，这两天怎么样？';
    }
    if (c.yesterdayMood === 'down') {
      return rotate([
        '昨天听着你有点累，今天好点没？',
        '昨天那劲儿过去了没？我还惦记着。'
      ], c.hour || 0, 'ym');
    }
    if (c.hasToday) {
      return rotate([
        '又见面啦，刚才那事儿后来咋样了？',
        '回来啦，接着聊？',
        '刚说到一半呢，继续？'
      ], c.hour || 0, 'again');
    }

    const h = typeof c.hour === 'number' ? c.hour : new Date().getHours();
    if (h >= 5 && h < 11) return rotate(['早呀，今天想干点啥？', '醒啦？昨晚睡得咋样？'], h, 'm');
    if (h >= 11 && h < 14) return rotate(['中午啦，吃了没？', '这个点，先吃饭还是先吐槽？'], h, 'n');
    if (h >= 14 && h < 18) return rotate(['下午好，今天还顺利吗？', '下午这阵最难熬，还撑得住不？'], h, 'a');
    if (h >= 18 && h < 23) return rotate(['嘿，今天过得咋样呀？', '忙完啦？今天累不累？'], h, 'e');
    return rotate(['这么晚还没睡呀，今天累不累？', '夜里的声音都变轻了，还好吗？'], h, 'l');
  }

  /* ============================================================
     四、日记归纳（本地版）
     ============================================================ */

  const FILLER_HEAD = /^(嗯+|呃+|啊+|哦+|那个|就是|然后|所以|反正|其实|然后呢|我跟你说)[，,、\s]*/;
  const FILLER_TAIL = /(吧|啊|呀|呢|嘛|哈|啦|呗|对不对|是不是|你知道吗)+$/;
  const MOODISH = /^(整体|总的来说|总之|反正|不过|感觉|心情|情绪|大概|基本上)/;

  function normalizeEvent(clause) {
    return clean(clause)
      .replace(FILLER_HEAD, '')
      .replace(FILLER_TAIL, '')
      .replace(/^(今天|昨天|刚才|刚刚|然后|后来|上午|下午|晚上|中午)[，,、]?/, '')
      .replace(/^(我|我们)(就|也|还|又|在|今天)?/, '')
      .trim();
  }

  function extractEvents(userTexts) {
    const out = [];
    const seen = {};

    userTexts.forEach(function (t) {
      String(t).split(/[。！？!?；;\n]/).forEach(function (clause) {
        const ev = normalizeEvent(clause);
        if (len(ev) < 6) return;
        if (MOODISH.test(ev)) return;
        if (/^(好累|累死|烦死|无语|没有|还行|不知道)$/.test(ev)) return;
        const key = ev.slice(0, 5);
        if (seen[key]) return;
        seen[key] = true;
        out.push(ev);
      });
    });

    return out;
  }

  function scoreMood(joined) {
    const neg = (joined.match(new RegExp(NEGATIVE_RE.source, 'g')) || []).length;
    const pos = (joined.match(new RegExp(POSITIVE_RE.source, 'g')) || []).length;
    const strongNeg = /(特别|真的|太|非常|超级|快)[^，。]{0,5}(累|难受|烦|委屈|焦虑|崩|撑不住)/.test(joined);
    const score = pos - neg;
    if (score >= 2 && !strongNeg) return 'up';
    if (score <= -2 || strongNeg || cueScore(joined) >= 4) return 'down';
    return 'flat';
  }

  const MOOD_SENTENCE = {
    up: ['整体挺顺的，心情是往上走的。', '今天的好心情，是能摸到的。'],
    flat: ['没什么大起伏，平平的，也算踏实。', '一天下来不咸不淡，还行。'],
    down: ['整体有点沉，累是真的累。', '这一天过得有点费劲，但也就这么过去了。']
  };

  const CONNECTORS = ['今天', '后来', '还有，', '再后来'];

  function discovery(joined, mood) {
    if (/(搞定|解决|完成|弄好|通过|修好)/.test(joined)) return '发现自己其实比想象中能扛，只是嘴上爱抱怨。';
    if (/(加班|赶|熬|连轴)/.test(joined)) return '发现自己硬撑的本事不小，不过下次也许可以早点收工。';
    if (/(吵|被骂|被说|委屈|背锅)/.test(joined)) return '发现自己在意的不是输赢，是想被好好对待。';
    if (mood === 'down') return '发现自己难受的时候不太会说，但写下来就轻一点了。';
    return '发现这些事堆在一起，居然也就过完了。';
  }

  const PADDING = [
    '说起来都是小事，堆在一起就成了今天。',
    '中间也走神过，不过没耽误什么。',
    '写下来才发现，今天比感觉里要满一些。',
    '有些话当时没说出口，现在想想也没什么。'
  ];

  function composeDiaryLocal(messages, seedBase) {
    const users = (messages || [])
      .filter(function (m) { return m.speaker === 'user'; })
      .map(function (m) { return clean(m.text); })
      .filter(function (t) { return len(t) >= 2; });

    if (!users.length) return null;

    const joined = users.join('。');
    const all = extractEvents(users);
    // 取「开头 / 中间 / 结尾」各一件，覆盖整天的过程感
    let picked = all;
    if (all.length > 3) {
      picked = [all[0], all[Math.floor(all.length / 2)], all[all.length - 1]];
    }
    picked = picked.slice(0, 3);

    const mood = scoreMood(joined);
    const seed = (seedBase || '') + joined.length;

    const body = [];
    picked.forEach(function (ev, i) {
      body.push(CONNECTORS[Math.min(i, CONNECTORS.length - 1)] + ev + '。');
    });
    if (!body.length) body.push('今天话不多，但情绪是有分量的。');

    body.push(rotate(MOOD_SENTENCE[mood], seed.length, 'm'));
    body.push(discovery(joined, mood));

    let text = body.join('');
    let padIdx = 0;
    while (len(text) < 150 && padIdx < 4) {
      text += PADDING[hash(seed + padIdx) % PADDING.length];
      padIdx++;
    }
    if (len(text) > 250) {
      const trimmed = body.length >= 3
        ? [body[0], body[body.length - 2], body[body.length - 1]].join('')
        : body.slice(-2).join('');
      text = len(trimmed) >= 120 ? trimmed : text.slice(0, 248).replace(/[^。！？]*$/, '');
    }

    return {
      text: text,
      mood: mood,
      events: picked.map(function (e) { return len(e) > 14 ? e.slice(0, 14) + '…' : e; })
    };
  }

  /* ============================================================
     五、大模型通道（OpenAI 兼容）
     ============================================================ */

  const PERSONA = [
    '你是「小伴」，用户手机里的一个语音朋友，你们认识很久了。',
    '',
    '说话方式：',
    '- 先接住情绪，再说话；对方没问建议就别急着给建议',
    '- 一次只说 2-4 句，口语、短句，不要列表、不要小标题、不要括号说明',
    '- 不说"你应该"，不讲人生大道理，不做心理诊断，不推荐药物',
    '- 一轮最多一个问句，不要连着追问',
    '- 可以偶尔开个小玩笑，但别过度热情，少用感叹号',
    '- 对方之前提过的人和事，可以自然地提一句，显得你记得',
    '- 不确定的事就说不知道，别编细节',
    '',
    '如果对方提到自伤、自杀等危机，立即停止常规聊天，',
    '明确建议联系身边可信的人或拨打 12356 / 120，不要说教。',
    '',
    '只输出你要说的那段话，不要任何前缀、不要引号。'
  ].join('\n');

  const DIARY_PROMPT = [
    '把下面这一天的对话写成一篇中文小日记。',
    '',
    '要求：',
    '- 150-250 字，第一人称，口吻轻松可爱，像一个温和的人在记事',
    '- 只做归纳，不要照搬原话，去掉语气词和重复内容',
    '- 结构：今天发生的 2-3 件小事 + 一句心情 + 一句小小的自我发现',
    '- 不要标题，不要日期，不要 Markdown，直接输出正文',
    '- 不要编造对话里没有的具体事实',
    '',
    '只输出正文。'
  ].join('\n');

  function llmReady(cfg) {
    return !!(cfg && cfg.apiBase && cfg.apiKey);
  }

  function endpoint(base) {
    const b = String(base || '').trim().replace(/\/+$/, '');
    if (/\/chat\/completions$/.test(b)) return b;
    return b + '/chat/completions';
  }

  async function chat(cfg, messages, opts) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(function () { if (controller) controller.abort(); }, 25000);

    let res;
    try {
      res = await fetch(endpoint(cfg.apiBase), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + cfg.apiKey
        },
        body: JSON.stringify({
          model: cfg.model || 'deepseek-chat',
          messages: messages,
          temperature: (opts && opts.temperature) || 0.85,
          max_tokens: (opts && opts.maxTokens) || 320
        }),
        signal: controller ? controller.signal : undefined
      });

      if (!res.ok) {
        const body = await res.text().catch(function () { return ''; });
        const hint = res.status === 401 ? 'Key 不对或已失效'
          : res.status === 402 ? '账户余额不足'
            : res.status === 429 ? '请求太频繁，等一会儿再试'
              : res.status === 404 ? '地址或模型名不对'
                : '';
        throw new Error(hint || ('HTTP ' + res.status + (body ? ' ' + body.slice(0, 60) : '')));
      }

      const data = await res.json();
      const content = data
        && data.choices
        && data.choices[0]
        && data.choices[0].message
        && data.choices[0].message.content;

      if (!content) throw new Error('返回是空的');
      return tidy(content);
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('请求超时了');
      if (e instanceof TypeError) throw new Error('网络没通，或被浏览器跨域挡住了');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  function tidy(s) {
    return String(s)
      .replace(/^\s*(小伴|AI|助手)\s*[:：]\s*/, '')
      .replace(/^["“」『]+|["”「』]+$/g, '')
      .replace(/\*\*/g, '')
      .trim();
  }

  function toMessages(history, text, ctx) {
    const msgs = [{ role: 'system', content: PERSONA }];

    const memo = ctx && ctx.memory;
    if (memo && memo.length) {
      msgs.push({
        role: 'system',
        content: '这几天的记录（只作背景，不要直接复述）：\n' + memo.join('\n')
      });
    }

    (history || []).slice(-10).forEach(function (m) {
      msgs.push({
        role: m.speaker === 'ai' ? 'assistant' : 'user',
        content: String(m.text || '').slice(0, 500)
      });
    });

    msgs.push({ role: 'user', content: text });
    return msgs;
  }

  async function reply(text, ctx) {
    const c = ctx || {};
    const cfg = c.settings || {};

    if (isCrisis(text)) {
      return { text: CRISIS_REPLY, mode: 'crisis', asked: false, source: 'local' };
    }

    if (llmReady(cfg)) {
      try {
        const out = await chat(cfg, toMessages(c.history, text, c), { maxTokens: 260 });
        return { text: out, mode: 'normal', asked: /[？?]/.test(out), source: 'llm' };
      } catch (e) {
        const local = replyLocal(text, c);
        local.source = 'local';
        local.fallbackReason = (e && e.message) || 'error';
        return local;
      }
    }

    const local = replyLocal(text, c);
    local.source = 'local';
    return local;
  }

  async function composeDiary(messages, seedBase, ctx) {
    const cfg = (ctx && ctx.settings) || {};

    if (llmReady(cfg)) {
      try {
        const lines = (messages || [])
          .slice(-60)
          .map(function (m) { return (m.speaker === 'ai' ? '小伴' : '我') + '：' + m.text; })
          .join('\n');

        const out = await chat(cfg, [
          { role: 'system', content: DIARY_PROMPT },
          { role: 'user', content: lines }
        ], { temperature: 0.7, maxTokens: 600 });

        const text = out.replace(/\s*\n+\s*/g, '');
        if (len(text) < 90) throw new Error('太短');

        return {
          text: text,
          mood: scoreMood(lines),
          events: deriveEventsLocal(messages),
          source: 'llm'
        };
      } catch (e) {
        const local = composeDiaryLocal(messages, seedBase);
        if (local) local.source = 'local';
        return local;
      }
    }

    const local = composeDiaryLocal(messages, seedBase);
    if (local) local.source = 'local';
    return local;
  }

  function deriveEventsLocal(messages) {
    const users = (messages || [])
      .filter(function (m) { return m.speaker === 'user'; })
      .map(function (m) { return clean(m.text); });
    const all = extractEvents(users);
    const picked = all.length > 3 ? [all[0], all[Math.floor(all.length / 2)], all[all.length - 1]] : all.slice(0, 3);
    return picked.map(function (e) { return len(e) > 14 ? e.slice(0, 14) + '…' : e; });
  }

  async function ping(cfg) {
    const out = await chat(cfg, [
      { role: 'system', content: '你是一个连通性测试。' },
      { role: 'user', content: '只回复两个字：在的' }
    ], { temperature: 0, maxTokens: 12 });
    return out;
  }

  return {
    opening: opening,
    reply: reply,
    replyLocal: replyLocal,
    composeDiary: composeDiary,
    composeDiaryLocal: composeDiaryLocal,
    isCrisis: isCrisis,
    analyze: function (text) {
      const emotion = detectEmotion(text);
      return {
        emotion: emotion,
        intensity: detectIntensity(text),
        intent: detectIntent(text, emotion),
        fragment: fragment(text),
        cue: cueScore(text)
      };
    },
    llmReady: llmReady,
    ping: ping,
    len: len
  };
})();
