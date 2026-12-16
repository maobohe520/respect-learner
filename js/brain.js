/* brain.js — 开场白 / 回应 / 日记归纳
   现在是内置规则引擎，接口保持稳定；接入大模型时只换实现。 */

window.Brain = (function () {

  /* ---------------- 工具 ---------------- */

  function hash(str) {
    let h = 5381;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  function pick(list, seed) {
    if (!list || !list.length) return '';
    return list[hash(String(seed)) % list.length];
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

  /* ---------------- 危机识别 ---------------- */

  const CRISIS_RE = /(自杀|自残|自伤|割腕|跳楼|上吊|吞药|不想活|活不下去|活着没意思|活着没意义|结束(自己的)?生命|了结自己|想死(?!你)|想去死|不如死)/;

  function isCrisis(text) {
    return CRISIS_RE.test(String(text || ''));
  }

  const CRISIS_REPLY =
    '我先停一下，这句我不想当成普通聊天带过去。' +
    '现在先做一件事：联系一个能立刻到你身边的人，或者拨 12356（心理援助热线）。' +
    '如果你已经有具体的打算，请直接打 120。' +
    '我在这儿，但我们先保证你是安全的。';

  /* ---------------- 情绪 ---------------- */

  const EMOTIONS = [
    {
      key: 'tired',
      re: /(累|疲惫|困死|熬夜|加班|没力气|撑不住|扛不住|好困)/,
      word: '累'
    },
    {
      key: 'sad',
      re: /(委屈|难过|想哭|哭了|失落|沮丧|难受|心酸|被说|被骂|不被理解)/,
      word: '委屈'
    },
    {
      key: 'angry',
      re: /(生气|好气|气死|烦死|讨厌|火大|吵架|吵了|不公平|凭什么|恶心)/,
      word: '气'
    },
    {
      key: 'anxious',
      re: /(焦虑|紧张|慌|害怕|担心|压力|睡不着|失眠|来不及|怕做不好|心慌)/,
      word: '慌'
    },
    {
      key: 'lonely',
      re: /(孤独|一个人|没人|寂寞|空落落|没人懂)/,
      word: '孤单'
    },
    {
      key: 'numb',
      re: /(没意思|无聊|麻木|提不起劲|摆烂|就这样吧|无所谓)/,
      word: '没劲'
    }
  ];

  const POSITIVE_RE = /(开心|高兴|顺利|搞定|弄好|修好|修完|完成|通过|成功|喜欢|好吃|舒服|放松|爽|夸我|惊喜|期待|升职|加薪|赢了|解决|不错|挺好|有意思|提前下班)/;

  function detectEmotion(text) {
    const s = String(text || '');
    for (let i = 0; i < EMOTIONS.length; i++) {
      if (EMOTIONS[i].re.test(s)) return EMOTIONS[i];
    }
    return null;
  }

  /* ---------------- 开场白（≤ 25 字） ---------------- */

  function opening(ctx) {
    const c = ctx || {};

    if (c.daysSince >= 2) {
      return pick([
        '好几天没见咯，最近忙啥呢？',
        '好久没听到你声音了，还好吗？'
      ], c.seed);
    }

    if (c.yesterdayMood === 'down') {
      return pick([
        '昨天听着你有点累，今天好点没？',
        '昨天那劲儿过去了没？我还惦记着。'
      ], c.seed);
    }

    if (c.hasToday) {
      return pick([
        '又见面啦，刚才那事儿后来咋样了？',
        '回来啦，接着聊？',
        '刚说到一半呢，继续？'
      ], c.seed);
    }

    const h = typeof c.hour === 'number' ? c.hour : new Date().getHours();

    if (h >= 5 && h < 11) {
      return pick(['早呀，今天想干点啥？', '醒啦？昨晚睡得咋样？'], c.seed);
    }
    if (h >= 11 && h < 14) {
      return pick(['中午啦，吃了没？', '这个点，先吃饭还是先吐槽？'], c.seed);
    }
    if (h >= 14 && h < 18) {
      return pick(['下午好，今天还顺利吗？', '下午这阵最难熬，还撑得住不？'], c.seed);
    }
    if (h >= 18 && h < 23) {
      return pick(['嘿，今天过得咋样呀？', '忙完啦？今天累不累？'], c.seed);
    }
    return pick(['这么晚还没睡呀，今天累不累？', '夜里的声音都变轻了，还好吗？'], c.seed);
  }

  /* ---------------- 回应 ---------------- */

  const SUPPORT = {
    tired: {
      empathy: ['今天是真的累了。', '这一声「累」我听见了。', '听着就觉得电量快见底了。'],
      reframe: [
        '累的时候人容易觉得自己什么都没做好，其实只是电量低了，不是能力低了。',
        '事多不等于你不行，只是今天排得太满了。'
      ],
      action: [
        '先去倒杯热水，喝完再回来说一句话。',
        '站起来走到窗边看一眼外面，两分钟就够。'
      ]
    },
    sad: {
      empathy: ['被这么对待，委屈是应该的。', '这话听着就有点堵。', '嗯，换我我也会难受。'],
      reframe: [
        '有件事没做好，不等于你这个人不够好。',
        '很多时候不是你的问题，只是刚好撞上了。'
      ],
      action: [
        '要不要先把刚才那段写下来一行，写完就合上手机。',
        '先别急着想明白，去洗把脸，回来我们慢慢说。'
      ]
    },
    angry: {
      empathy: ['换我我也上火。', '这事儿确实让人窝火。', '气是正常的，别先怪自己。'],
      reframe: [
        '气的是那件事，不是你自己。',
        '在气头上做的判断，通常比事情本身更伤人。'
      ],
      action: [
        '先别回消息，去洗把脸再决定。',
        '把最想说的那句骂人的话打出来，别发，然后删掉。'
      ]
    },
    anxious: {
      empathy: ['心里悬着的时候最难熬。', '这种等着的滋味不好受。', '慌起来的时候，脑子是停不下来的。'],
      reframe: [
        '你担心的事，有一半还没发生。',
        '把「还没做」和「做不好」分开看，会轻一点。'
      ],
      action: [
        '跟我说说最坏的情况是什么，说完往往就没那么大了。',
        '只挑一件五分钟能做完的，先做完它。'
      ]
    },
    lonely: {
      empathy: ['一个人待着的时候，声音会变得特别大。', '那种空落落的感觉我懂。'],
      reframe: [
        '想被陪着，不是什么过分的要求。',
        '不用非得有事才找人说话。'
      ],
      action: [
        '我在这儿，你随便说点什么都行。',
        '今天有没有哪一刻，你其实想跟谁说句话？'
      ]
    },
    numb: {
      empathy: ['提不起劲的时候，连「想说点什么」都费劲。', '这种淡淡的没意思，挺磨人的。'],
      reframe: [
        '不是你对生活没兴趣了，是最近消耗得有点多。',
        '什么都不想做，也是一种需要休息的信号。'
      ],
      action: [
        '今天就别安排了，找件最没负担的小事做，比如吃口甜的。',
        '要不要跟我说说，上一次觉得有意思是什么时候？'
      ]
    }
  };

  const POSITIVE_LINES = [
    '这事儿成了，替你高兴一下。',
    '听着就挺顺的，值当高兴。',
    '这个可以记一笔，今天不算白过。'
  ];

  const POSITIVE_FOLLOW = [
    '最让你松口气的是哪一步？',
    '当时心里是不是偷偷得意了一下？',
    '这算不算最近少有的顺？'
  ];

  const NORMAL_OPEN = [
    '嗯，我听着呢。',
    '这个我记下了。',
    '嗯嗯，继续说。'
  ];

  const NORMAL_FOLLOW = [
    '那会儿你心里在想什么？',
    '后来呢？',
    '这事儿最烦的是哪一部分？'
  ];

  function joinSentences(list) {
    return list.filter(Boolean).join('');
  }

  function reply(text, ctx) {
    const c = ctx || {};
    const raw = clean(text);

    if (!raw) {
      return { text: '嗯？我没听清，再说一遍？', mode: 'normal' };
    }

    if (isCrisis(raw)) {
      return { text: CRISIS_REPLY, mode: 'crisis' };
    }

    const emo = detectEmotion(raw);
    const seed = c.seed || raw;

    if (emo) {
      const pack = SUPPORT[emo.key];
      return {
        text: joinSentences([
          pick(pack.empathy, seed + 'e'),
          pick(pack.reframe, seed + 'r'),
          pick(pack.action, seed + 'a')
        ]),
        mode: 'support'
      };
    }

    if (POSITIVE_RE.test(raw)) {
      const withFollow = !c.lastAiAsked;
      return {
        text: joinSentences([
          pick(POSITIVE_LINES, seed),
          withFollow ? pick(POSITIVE_FOLLOW, seed + 'f') : ''
        ]),
        mode: 'normal',
        asked: withFollow
      };
    }

    const isQuestion = /[？?]\s*$/.test(raw) || /(吗|呢|么|咋办|怎么办|该不该|要不要)\s*$/.test(raw);

    if (isQuestion) {
      return {
        text: joinSentences([
          pick(['这个我还真不敢替你下结论。', '不太好说，我怕说轻了。'], seed),
          pick(['你自己心里更偏向哪边？', '如果不用考虑别人，你会怎么选？'], seed + 'q')
        ]),
        mode: 'normal',
        asked: true
      };
    }

    const withFollow = !c.lastAiAsked;
    return {
      text: joinSentences([
        pick(NORMAL_OPEN, seed),
        withFollow ? pick(NORMAL_FOLLOW, seed + 'f') : ''
      ]),
      mode: 'normal',
      asked: withFollow
    };
  }

  /* ---------------- 日记归纳 ---------------- */

  const FILLER_HEAD = /^(嗯+|呃+|啊+|哦+|那个|就是|然后|所以|反正|其实|然后呢|我跟你说)[，,、\s]*/;
  const FILLER_TAIL = /(吧|啊|呀|呢|嘛|哈|啦|呗|对不对|是不是|你知道吗)+$/;
  // 「整体嘛，累是累的」这类是感受，不是做过的事
  const MOODISH = /^(整体|总的来说|总之|反正|不过|感觉|心情|情绪|大概|基本上)/;

  function normalizeEvent(clause) {
    let s = clean(clause)
      .replace(FILLER_HEAD, '')
      .replace(FILLER_TAIL, '')
      .replace(/^(今天|昨天|刚才|刚刚|然后|后来|上午|下午|晚上|中午)[，,、]?/, '')
      .replace(/^(我|我们)(就|也|还|又|在|今天)?/, '')
      .trim();
    return s;
  }

  function extractEvents(userTexts) {
    const out = [];
    const seen = {};

    userTexts.forEach(function (t) {
      String(t)
        .split(/[。！？!?；;\n]/)
        .forEach(function (clause) {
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
    const neg = (joined.match(/(累|烦|难受|委屈|焦虑|压力|失眠|哭|崩溃|孤独|没意思|不想|失败|吵|气|怕|慌|加班|被骂|来不及|后悔)/g) || []).length;
    const pos = (joined.match(/(开心|高兴|顺利|搞定|完成|通过|喜欢|好吃|舒服|放松|爽|成功|夸|惊喜|期待|不错|挺好|有意思|解决|满意)/g) || []).length;
    const score = pos - neg;
    if (score >= 2) return 'up';
    if (score <= -2) return 'down';
    return 'flat';
  }

  const MOOD_SENTENCE = {
    up: ['整体挺顺的，心情是往上走的。', '今天的好心情，是能摸到的。'],
    flat: ['没什么大起伏，平平的，也算踏实。', '一天下来不咸不淡，还行。'],
    down: ['整体有点沉，累是真的累。', '这一天过得有点费劲，但也就这么过去了。']
  };

  const CONNECTORS = ['今天', '后来', '还有，', '再后来'];

  function discovery(joined, mood) {
    if (/(搞定|解决|完成|弄好|通过|修好)/.test(joined)) {
      return '发现自己其实比想象中能扛，只是嘴上爱抱怨。';
    }
    if (/(加班|赶|熬|连轴)/.test(joined)) {
      return '发现自己硬撑的本事不小，不过下次也许可以早点收工。';
    }
    if (/(吵|被骂|被说|委屈)/.test(joined)) {
      return '发现自己在意的不是输赢，是想被好好对待。';
    }
    if (mood === 'down') {
      return '发现自己难受的时候不太会说，但写下来就轻一点了。';
    }
    return '发现这些事堆在一起，居然也就过完了。';
  }

  const PADDING = [
    '说起来都是小事，堆在一起就成了今天。',
    '中间也走神过，不过没耽误什么。',
    '写下来才发现，今天比感觉里要满一些。',
    '有些话当时没说出口，现在想想也没什么。'
  ];

  function composeDiary(messages, prev, seedBase) {
    const users = (messages || [])
      .filter(function (m) { return m.speaker === 'user'; })
      .map(function (m) { return clean(m.text); })
      .filter(function (t) { return len(t) >= 2; });

    if (!users.length) return null;

    const joined = users.join('。');
    const events = extractEvents(users).slice(0, 3);
    const mood = scoreMood(joined);
    const seed = (seedBase || '') + joined.length;

    const body = [];
    events.forEach(function (ev, i) {
      const conn = CONNECTORS[Math.min(i, CONNECTORS.length - 1)];
      body.push(conn + ev + '。');
    });

    if (!body.length) {
      // 没有可归纳的具体事，就写感受本身
      body.push('今天话不多，但情绪是有分量的。');
    }

    body.push(pick(MOOD_SENTENCE[mood], seed + 'm'));
    body.push(discovery(joined, mood));

    let text = body.join('');

    // 不足 150 字时，补一两句真的成立的观察，不编具体事件
    let padIdx = 0;
    while (len(text) < 150 && padIdx < 4) {
      text += PADDING[(hash(seed + padIdx) % PADDING.length)];
      padIdx++;
    }

    // 超过 250 字，优先砍事件句
    if (len(text) > 250) {
      const trimmed = body.length >= 3
        ? [body[0], body[body.length - 2], body[body.length - 1]].join('')
        : body.slice(-2).join('');
      text = len(trimmed) >= 120 ? trimmed : text.slice(0, 248).replace(/[^。！？]*$/, '');
    }

    return {
      text: text,
      mood: mood,
      events: events.map(function (e) { return len(e) > 14 ? e.slice(0, 14) + '…' : e; })
    };
  }

  return {
    opening: opening,
    reply: reply,
    composeDiary: composeDiary,
    isCrisis: isCrisis,
    scoreMood: scoreMood,
    detectEmotion: detectEmotion,
    len: len
  };
})();
