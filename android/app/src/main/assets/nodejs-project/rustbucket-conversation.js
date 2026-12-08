'use strict';

/*
 * Conversation layer for Rustbucket.
 *
 * This module owns turn-taking, follow-up resolution, and natural replies. It
 * is deliberately deterministic and local: no network and no model required.
 * Code actions stay in rustbucket-reasoner.js; this layer decides whether the
 * user is talking, asking about the conversation, or asking for code work.
 */

const FILE_PATTERN =
  /(?:`([^`\n]+?\.(?:kt|java|js|jsx|ts|tsx|rs|c|cc|cpp|h|hpp|cs|py|go|xml|gradle|kts|json|md|html|css))`)|(?:\b([\w./-]+\.(?:kt|java|js|jsx|ts|tsx|rs|c|cc|cpp|h|hpp|cs|py|go|xml|gradle|kts|json|md|html|css))\b)/g;

function lower(value) {
  return String(value || '').toLowerCase();
}

function bare(value) {
  return lower(value)
    .replace(/[!.?]+$/g, '')
    .trim();
}

function stripGreeting(value) {
  return lower(value)
    .trim()
    .replace(
      /^(?:hi|hello|hey|yo|good (?:morning|afternoon|evening))(?:\s+there)?(?:[\s,!.]+|$)/,
      '',
    )
    .trim();
}

function filePaths(value) {
  const out = [];
  const text = String(value || '');
  for (const match of text.matchAll(FILE_PATTERN)) {
    const file = (match[1] || match[2] || '').replace(/^\.\//, '');
    if (!file || file.startsWith('http') || out.includes(file)) continue;
    out.push(file);
  }
  return out;
}

function turns(history) {
  return Array.isArray(history)
    ? history.filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof item.prompt === 'string' &&
          item.prompt.trim(),
      )
    : [];
}

function lastTurn(history) {
  const list = turns(history);
  return list.length ? list[list.length - 1] : null;
}

function lastPrompt(history) {
  const turn = lastTurn(history);
  return turn ? String(turn.prompt || '').trim() : '';
}

function lastAnswer(history) {
  const turn = lastTurn(history);
  return turn ? String(turn.answer || '').trim() : '';
}

function recentPrompts(history, limit = 4) {
  return turns(history)
    .slice(-limit)
    .map((item) => String(item.prompt || '').trim())
    .filter(Boolean);
}

function rememberedFacts(history) {
  const facts = [];
  for (const item of turns(history)) {
    const match = String(item.prompt || '').match(
      /\b(?:remember (?:that )?|from now on,? )(.+)$/i,
    );
    if (match && match[1].trim()) facts.push(match[1].trim());
  }
  return facts;
}

function lastBuiltFile(history) {
  const list = turns(history);
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const match = String(list[index].answer || '').match(
      /##\s*Built\s+`([^`]+)`/i,
    );
    if (match) return match[1];
  }
  return '';
}

function lastFilePath(history) {
  const built = lastBuiltFile(history);
  if (built) return built;
  const list = turns(history);
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const paths = filePaths(
      `${list[index].answer || ''}\n${list[index].prompt || ''}`,
    );
    if (paths.length) return paths[0];
  }
  return '';
}

function preferredName(history) {
  const list = turns(history);
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const match = String(list[index].prompt || '').match(
      /\b(?:call me|my name is)\s+([A-Za-z][A-Za-z0-9_-]{1,30})\b/i,
    );
    if (match) return match[1];
  }
  return '';
}

function wantsConcise(history) {
  return turns(history).some((item) =>
    /\b(?:be concise|short answers?|briefly|less detail|keep it short|one sentence)\b/i.test(
      item.prompt || '',
    ),
  );
}

function wantsDetail(history) {
  return turns(history).some((item) =>
    /\b(?:more detail|explain more|in depth|deep dive|walk me through)\b/i.test(
      item.prompt || '',
    ),
  );
}

function summaryLine(value, limit = 240) {
  const plain = String(value || '')
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';
  const first = plain.split(/[.!?]\s+/)[0] || plain;
  return first.length > limit ? `${first.slice(0, limit - 1)}…` : first;
}

function isMood(text) {
  return /^(?:how are you|how'?s it going|what'?s up|you good|how do you feel|how'?s your day)$/.test(
    text,
  );
}

function isThanks(text) {
  return /^(?:thanks(?: a lot| so much)?|thank you(?: so much| very much)?|cheers|appreciate it|much appreciated)$/.test(
    text,
  );
}

function isFarewell(text) {
  return /^(?:bye|good ?bye|see you|later|good night|goodnight|that'?s all|that is all)$/.test(
    text,
  );
}

function isApology(text) {
  return /^(?:sorry(?: about that)?|my bad|apologies|i apologize)$/.test(text);
}

function isIdentity(text) {
  return /^(?:who are you|what are you|what can you do|what do you do|help|help me get started|what'?s your name|what is your name|are you (?:real|human|an ai|a bot)|do you have feelings|are you alive|what are you doing|status)$/.test(
    text,
  );
}

function isChatRequest(text) {
  return (
    /\b(?:can|could|will|would) you (?:chat|talk|have a conversation|understand me|hear me|listen)\b/.test(
      text,
    ) ||
    /\b(?:let'?s|can we|i want to|i would like to)\s+(?:chat|talk)\b/.test(
      text,
    ) ||
    /\b(?:talk to me|chat with me|speak to me|are you there)\b/.test(text) ||
    /\b(?:are you|do you)\s+(?:chat|conversational|able to talk)\b/.test(text)
  );
}

function metaMode(text) {
  if (
    /\b(?:what do you remember|what did i tell you|do you remember)\b/.test(
      text,
    )
  ) {
    return 'memory';
  }
  if (
    /\b(?:what did (?:i|we) (?:ask|say|talk about|discuss)|what was (?:my|the) (?:last|previous) (?:question|prompt|task)|what were we (?:talking|doing))\b/.test(
      text,
    )
  ) {
    return 'ask';
  }
  if (/\bsummari[sz]e\b/.test(text)) return 'summary';
  if (
    /\b(?:repeat (?:that|your answer)|say (?:that|it) again|what did you (?:just )?say)\b/.test(
      text,
    )
  ) {
    return 'repeat';
  }
  if (/\b(?:continue|go on|keep going)\b/.test(text)) return 'continue';
  if (/\b(?:tell me more|more detail|expand|elaborate)\b/.test(text))
    return 'more';
  if (/\b(?:shorter|simpler|brief|eli5|too long)\b/.test(text))
    return 'shorter';
  if (/\bwhy\b/.test(text)) return 'why';
  return 'explain';
}

function isMeta(text) {
  return /\b(?:what did (?:i|we) (?:ask|say|talk about|discuss)|what was (?:my|the) (?:last|previous) (?:question|prompt|task)|what were we (?:talking|doing)|summari[sz]e|repeat (?:that|your answer)|say (?:that|it) again|what did you (?:just )?say|what do you remember|what did i tell you|do you remember|continue|go on|keep going|tell me more|more detail|expand|elaborate|shorter|simpler|eli5|too long|why\??$|explain (?:that|your answer))\b/.test(
    text,
  );
}

function isCorrection(text) {
  return /^(?:no|nope|actually|i mean|i meant|not that)[, ]+(?:i (?:meant|mean)|the|that|this|it)\b/.test(
    text,
  );
}

function isPreference(text) {
  return /^(?:call me\s+\w+|my name is\s+\w+|remember (?:that|this)|from now on|i prefer|please (?:be|use|keep|answer)|be (?:concise|brief|short)|keep it short|use short answers|answer briefly|use .+ instead|don'?t use|stop using)\b/.test(
    text,
  );
}

function isOpinion(text) {
  return /^(?:what do you think|what'?s your (?:opinion|take)|your (?:opinion|take)|do you think|should i|would you|do you like|which (?:is|one is) better|recommend|any advice|what would you do)\b/.test(
    text,
  );
}

function isFollowup(text, history) {
  if (!turns(history).length) return false;
  return /^(?:what|how) about\b|^(?:and|also)\b|^(?:tell me about|more about)\b/.test(
    text,
  );
}

function isAck(text) {
  return /^(?:yes|yeah|yep|sure|ok|okay|alright|do it|go ahead|please do|apply it|sounds good|perfect|great|proceed|let'?s do it)$/.test(
    text,
  );
}

function isCancel(text) {
  return /^(?:no|nope|no thanks|no thank you|stop|never ?mind|cancel|forget it|not now|wait)$/.test(
    text,
  );
}

function isClarify(text) {
  return /^(?:what|huh|i (?:don'?t|do not) understand|explain that|what do you mean|can you clarify|not sure what you mean|that doesn'?t make sense)\??$/.test(
    text,
  );
}

function conversationKind(task, history) {
  const text = bare(stripGreeting(task));
  if (!text) return { kind: 'identity' };
  if (isFarewell(text)) return { kind: 'farewell' };
  if (isApology(text)) return { kind: 'apology' };
  if (isThanks(text)) return { kind: 'thanks' };
  if (isMood(text)) return { kind: 'mood' };
  if (isChatRequest(text)) return { kind: 'identity' };
  if (isIdentity(text)) return { kind: 'identity' };
  if (isMeta(text)) return { kind: 'meta', mode: metaMode(text) };
  if (isCorrection(text)) return { kind: 'correction' };
  if (isPreference(text)) return { kind: 'preference' };
  if (isOpinion(text)) return { kind: 'opinion' };
  if (isFollowup(text, history)) return { kind: 'followup' };
  if (isAck(text)) return { kind: 'ack' };
  if (isCancel(text)) return { kind: 'cancel' };
  if (isClarify(text)) return { kind: 'clarify' };
  return null;
}

function identityReply(task, history) {
  const name = preferredName(history);
  const who = name ? `, ${name}` : '';
  const text = bare(stripGreeting(task));
  if (isThanks(text)) {
    return `You're welcome${who}. What should we work on next?`;
  }
  if (isMood(text)) {
    return `Running locally and ready${who}. I have the workspace index, the AST, and the native Rust/C++ brain available. What should I look at?`;
  }
  if (isChatRequest(text)) {
    return `Yes${who}. I can hold a normal conversation and keep the thread. Ask me anything, or point me at code and I will inspect the real workspace.`;
  }
  if (/what can you do|what do you do|help/.test(text)) {
    return [
      'I can hold a conversation and work on this workspace locally.',
      '',
      '- Answer questions about the project, files, and symbols',
      '- Explain code and read exact line ranges',
      '- Plan a change and generate a starting implementation',
      '- Apply safe fixes and run the verification gate',
      '- Review changes and search the codebase',
      '- Import Agent Skills and use them in later answers',
      '',
      'Tell me what you want to understand or change. I will ask a focused question if I need more context.',
    ].join('\n');
  }
  if (/what are you doing|status/.test(text)) {
    return 'I am idle and local. I can talk through a problem, inspect a file, plan a change, or run the verification gate. What should we do?';
  }
  if (
    /what'?s your name|what is your name|who are you|what are you/.test(text)
  ) {
    return 'I am Rustbucket, a local coding assistant on this device. I use a deterministic reasoning core plus a native Rust/C++ brain, with no Gemini request and no API key.';
  }
  if (/feelings|alive|real|human|bot|ai/.test(text)) {
    return 'I am a local software assistant, not a person. I do not have feelings, but I can reason about the workspace, explain tradeoffs, and carry a conversation.';
  }
  return `Hey${who}. What are we working on?`;
}

function farewellReply(history) {
  const name = preferredName(history);
  return `See you${name ? `, ${name}` : ''}. This chat stays on this device.`;
}

function apologyReply() {
  return 'No problem. Tell me what you want me to correct, and I will use the current conversation as context.';
}

function metaReply(task, history) {
  const mode = metaMode(bare(stripGreeting(task)));
  const list = turns(history);
  const prompt = lastPrompt(history);
  const answer = lastAnswer(history);
  if (!list.length) {
    return 'We have not discussed anything yet in this chat. Ask me about a file, a feature, or a decision, and I will keep the thread.';
  }
  if (mode === 'memory') {
    const facts = rememberedFacts(history);
    return facts.length
      ? `I remember:\n${facts.map((fact) => `- ${fact}`).join('\n')}`
      : 'I do not have a stored preference in this chat yet. Say "remember that ..." and I will keep it for the thread.';
  }
  if (mode === 'ask') {
    const prompts = recentPrompts(history, 4);
    return `You asked me:\n${prompts
      .map((item, index) => `${index + 1}. ${item}`)
      .join('\n')}\n\nThe last request was: "${prompt}"`;
  }
  if (mode === 'summary') {
    return `Here is the thread so far:\n${list
      .slice(-3)
      .map((item) => {
        const said = summaryLine(item.answer, 160);
        return `- You: ${item.prompt}${said ? `\n  Me: ${said}` : ''}`;
      })
      .join('\n')}`;
  }
  if (mode === 'repeat') {
    return `My last answer was about "${prompt}". Short version: ${summaryLine(
      answer,
      360,
    )}`;
  }
  if (mode === 'continue') {
    const built = lastBuiltFile(history);
    if (built) {
      return `The last build wrote \`${built}\`. I can wire it into navigation, add a test, or change a detail. Which one?`;
    }
    if (/##\s*Plan/i.test(answer)) {
      return `The plan for "${prompt}" is ready. Tell me the target file and I will start with step 1.`;
    }
    return `We were on "${prompt}". What should I do next?`;
  }
  if (mode === 'more') {
    return `The last answer covered "${prompt}". Which part should I expand: the reasoning, the code, or the verification?`;
  }
  if (mode === 'shorter') {
    return summaryLine(answer, 240) || 'There is nothing to shorten yet.';
  }
  if (mode === 'why') {
    if (/##\s*Built/i.test(answer)) {
      return `Because you asked me to build "${prompt}". I created the local implementation and ran the verification gate instead of only describing it. Tell me which part you want changed.`;
    }
    if (/##\s*Updated/i.test(answer)) {
      return `Because you asked for a change to the last file. I edited that file directly and ran the verification gate. If the change landed in the wrong place, name the target and I will correct it.`;
    }
    if (/##\s*Plan/i.test(answer)) {
      return `Because you asked for a plan for "${prompt}". I kept it to concrete steps against the real workspace instead of inventing files. Say which step to apply.`;
    }
    if (/not passed|failed|error/i.test(answer)) {
      return `Because the last result did not pass cleanly. The request was "${prompt}", and I reported the failure instead of claiming success. Do you want me to work on that failure?`;
    }
    if (/no matching|couldn't find|could not find/i.test(answer)) {
      return `Because the local index found no direct match for "${prompt}". I did not guess or call a hosted model. Give me a file or symbol and I will inspect it.`;
    }
    return `Because that was the local result for "${prompt}". I answered from the workspace index and AST, not a hosted model. If you meant a different sentence, quote it and I will explain that part.`;
  }
  return `The short version: ${summaryLine(
    answer,
    360,
  )}\n\nWhich part should I explain in more detail?`;
}

function opinionReply(task, history, context = {}) {
  const text = lower(stripGreeting(task));
  if (/do you like|your favorite|do you enjoy/.test(text)) {
    return 'I do not have preferences or feelings. I can compare options against your constraints if you tell me what matters: speed, simplicity, testability, or risk.';
  }
  const options = text.match(
    /(?:should i|between)\s+(.+?)\s+(?:or|vs\.?|versus)\s+(.+?)[?.!]*$/,
  );
  if (options) {
    return `It depends on the constraint. Use ${options[1].trim()} when you want the simpler or more familiar path; use ${options[2].trim()} when you need the stronger guarantee or the newer design. Tell me your priority and I will pick one.`;
  }
  const prompt = lastPrompt(history);
  const answer = lastAnswer(history);
  const promptIsChatter =
    /^(?:hi|hello|hey|yo|thanks|thank you|cheers|who are you|what are you|what can you do|what do you do|help|how are you|what do you think|why|what did i ask|what did you say|continue|go on)$/.test(
      bare(stripGreeting(prompt)),
    );
  if (!prompt || promptIsChatter) {
    return 'About what? Give me the file, feature, or decision you want my read on.';
  }
  let assessment =
    'I would start from the smallest change that can be verified, then expand.';
  if (/##\s*Built/i.test(answer)) {
    assessment =
      'The generated file is a starting point. I would wire it into the real navigation or call site, then add a focused test before calling it done.';
  } else if (/##\s*Plan/i.test(answer)) {
    assessment =
      'The plan is sound if the first step is a real call site. I would confirm the symbol and the file before writing anything.';
  } else if (/not passed|failed|error/i.test(answer)) {
    assessment =
      'The last result did not pass cleanly. Fix that first; adding features on top of a failing gate hides the real problem.';
  } else if (/##\s*Review/i.test(answer)) {
    assessment =
      'The review found concrete risks. I would take the highest-severity finding, verify it at the call site, and fix only that one.';
  }
  const hit =
    Array.isArray(context.hits) && context.hits.length
      ? ` The strongest local evidence is \`${context.hits[0].path}:${context.hits[0].line}\`.`
      : '';
  return `About "${prompt}"? My read: ${assessment}${hit} Do you want me to plan that, inspect the file, or make the change?`;
}

function clarifyReply(task, history) {
  const answer = lastAnswer(history);
  if (!answer) {
    return 'I have not said much yet. Tell me which part you want me to explain.';
  }
  return `The short version is: ${summaryLine(
    answer,
    360,
  )}\n\nIf that is not the part you meant, quote the sentence and I will explain it directly.`;
}

function ackReply(task, history) {
  const answer = lastAnswer(history);
  const prompt = lastPrompt(history);
  const built = lastBuiltFile(history);
  if (built) {
    return `That build already wrote \`${built}\`. Tell me the next change, or say "add a test" and I will work from that file.`;
  }
  if (/##\s*Plan/i.test(answer)) {
    return `I have the plan for "${prompt}". To apply it, name the target file or say "apply to <file>" and I will start with step 1.`;
  }
  return 'Okay. What should I do next?';
}

function cancelReply() {
  return 'Stopped. I will not apply or change anything else.';
}

function correctionReply(task, history) {
  const text = stripGreeting(task);
  const target = text.match(/(?:i )?(?:meant|mean)\s+(?:the\s+)?(.+)$/);
  const file = lastFilePath(history);
  const subject = target ? target[1].replace(/[?.!]+$/, '').trim() : '';
  if (file) {
    return `Got it — you mean ${subject || 'that part'} in \`${file}\`. What should change: the label, color, size, or action?`;
  }
  return `Got it. Which file or screen are you looking at${subject ? `, and what should change about ${subject}` : ''}?`;
}

function preferenceReply(task, history) {
  const raw = String(task || '').trim();
  const text = stripGreeting(task);
  const name = raw.match(
    /(?:call me|my name is)\s+([A-Za-z][A-Za-z0-9_-]{1,30})\b/i,
  );
  if (name) return `Got it, ${name[1]}. I will use that name in this chat.`;
  if (/concise|short|brief/i.test(text)) {
    return 'Got it. I will keep answers short unless you ask for detail.';
  }
  if (/more detail|explain more|in depth/i.test(text)) {
    return 'Got it. I will explain the reasoning and the exact files in more detail.';
  }
  const fact = raw.match(/\b(?:remember (?:that )?|from now on,? )(.+)$/i);
  if (fact && fact[1].trim()) {
    return `Got it. I will remember: ${fact[1].trim()}`;
  }
  return 'Got it. I will keep that in mind for this chat.';
}

function followupReply(task, history) {
  const text = stripGreeting(task);
  const subject = text
    .replace(/^(?:what|how) about\s*/i, '')
    .replace(/^(?:and|also)\s*/i, '')
    .replace(/[?.!]+$/, '')
    .trim();
  const prompt = lastPrompt(history);
  const file = filePaths(subject)[0];
  if (file) {
    return `You mean \`${file}\`? I can read it, outline it, search it, or plan a change in it. Which one?`;
  }
  if (!prompt) {
    return `Tell me what you want to know about ${subject || 'that'}.`;
  }
  return `In the context of "${prompt}", what do you want to know about ${
    subject || 'that'
  }: where it is, what it does, or how to change it?`;
}

const DEFINITIONS = [
  [
    /\bwhat is kotlin\b/,
    'Kotlin is a statically typed JVM language. On Android it is the default language for Compose and most modern app code.',
  ],
  [
    /\bwhat is (?:jetpack )?compose\b/,
    'Jetpack Compose is Android’s declarative UI toolkit. You describe the UI as composable functions, and Compose recomposes when state changes.',
  ],
  [
    /\bwhat is android\b/,
    'Android is a Linux-based mobile operating system. Apps run in a sandbox and use the Android SDK, Gradle, and usually Kotlin or Java.',
  ],
  [
    /\bwhat is rust\b/,
    'Rust is a compiled systems language with ownership and borrowing. It prevents many memory and data-race bugs at compile time.',
  ],
  [
    /\bwhat is (?:a )?viewmodel\b/,
    'A ViewModel holds UI state and survives configuration changes. It should not hold an Activity or View reference.',
  ],
  [
    /\bwhat is (?:a )?coroutine\b/,
    'A coroutine is a lightweight unit of asynchronous work. On Android, structured concurrency ties it to a lifecycle scope.',
  ],
  [
    /\bwhat is git\b/,
    'Git is a distributed version control system. A commit records a snapshot; a branch is a movable pointer to commits.',
  ],
];

function directAnswer(task) {
  const text = lower(stripGreeting(task));
  if (/\b(?:what time|what'?s the time|current time)\b/.test(text)) {
    return `The device time is ${new Date().toLocaleTimeString()}.`;
  }
  if (
    /\b(?:what(?:'s| is) the date|today'?s date|what day is it)\b/.test(text)
  ) {
    return `Today is ${new Date().toLocaleDateString()}.`;
  }
  if (/\b(?:tell me a joke|make me laugh|another joke)\b/.test(text)) {
    return 'A local build walks into a bar. The bartender says, “Sorry, we do not serve unresolved symbols.”';
  }
  for (const [pattern, answer] of DEFINITIONS) {
    if (pattern.test(text)) return answer;
  }
  const arithmetic = text.match(
    /^(?:what is |calculate |compute )?(-?\d+(?:\.\d+)?)\s*([+\-*/])\s*(-?\d+(?:\.\d+)?)$/,
  );
  if (arithmetic) {
    const left = Number(arithmetic[1]);
    const right = Number(arithmetic[3]);
    const value =
      arithmetic[2] === '+'
        ? left + right
        : arithmetic[2] === '-'
          ? left - right
          : arithmetic[2] === '*'
            ? left * right
            : right === 0
              ? NaN
              : left / right;
    if (Number.isFinite(value)) return `That is ${value}.`;
  }
  return '';
}

function answerQuestion(task, history) {
  const direct = directAnswer(task);
  if (direct) return direct;
  const text = lower(stripGreeting(task));
  if (/\b(?:can you|could you|will you|would you)\b/.test(text)) {
    return 'I can try. Tell me the file, symbol, or outcome you want, and I will work from the real workspace instead of guessing.';
  }
  if (/\b(?:how do i|how can i|how to)\b/.test(text)) {
    return 'I can walk through it, but I need the target. Which file, screen, or stack are you working in?';
  }
  const prompt = lastPrompt(history);
  if (prompt) {
    return `I do not have enough local context to answer that well. We were on "${prompt}". Are you asking about that, or about a file in the workspace?`;
  }
  return 'I do not have enough local context to answer that well. Give me a file, symbol, or goal, and I will inspect the workspace.';
}

function isWorkspaceQuestion(task) {
  const text = lower(task);
  if (!text) return false;
  if (filePaths(task).length) return true;
  return /\b(?:file|code|class|function|method|symbol|project|repo|repository|workspace|codebase|this app|screen|button|activity|composable|crash|bug|error|build|test|kotlin|java|rust|python|javascript|typescript|compose|gradle|android|api|database|server|component|module|package|import|variable|string|array|list|object|interface|enum|annotation|layout|view|fragment|intent|adapter|viewmodel|coroutine|flow|room|retrofit|dependency|version|release|commit|branch|merge|diff|patch|todo|readme|manifest|source|line)\b/.test(
    text,
  );
}

function isRefinement(task, history) {
  if (!turns(history).length) return false;
  const text = lower(task);
  const target =
    /\b(?:it|that|this|the (?:button|text|title|label|screen|color|layout|file|app|heading)|a (?:button|test|label|title|screen))\b/.test(
      text,
    );
  const action =
    /\b(?:make|change|set|turn|move|resize|rename|update|add|remove|delete|use|swap|replace|bigger|smaller|blue|red|green|dark|light|bold|center|align)\b/.test(
      text,
    );
  return target && action;
}

module.exports = {
  conversationKind,
  identityReply,
  farewellReply,
  apologyReply,
  metaReply,
  opinionReply,
  clarifyReply,
  ackReply,
  cancelReply,
  correctionReply,
  preferenceReply,
  followupReply,
  answerQuestion,
  directAnswer,
  isWorkspaceQuestion,
  isChatRequest,
  isRefinement,
  lastTurn,
  lastPrompt,
  lastAnswer,
  lastBuiltFile,
  lastFilePath,
  recentPrompts,
  rememberedFacts,
  preferredName,
  wantsConcise,
  wantsDetail,
  summaryLine,
  filePaths,
};
