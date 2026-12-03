/* Gemini CLI for Android - WebView terminal + menu controller. */
(function () {
  'use strict';

  var bridge = window.AndroidBridge || null;
  var params = new URLSearchParams(window.location.search);
  var token = params.get('token') || '';
  var $ = function (id) {
    return document.getElementById(id);
  };

  var terminalEl = $('terminal');
  var bootEl = $('boot');
  var bootTextEl = $('boot-text');
  var exitedEl = $('exited');
  var exitedTextEl = $('exited-text');
  var scrimEl = $('scrim');
  var menuEl = $('menu');
  var commandsEl = $('commands');
  var settingsEl = $('settings');
  var toastEl = $('toast');
  var statusDot = $('status-dot');
  var brandTitle = $('brand-title');
  var menuVersion = $('menu-version');

  var terminal = new Terminal({
    allowProposedApi: true,
    cursorBlink: true,
    cursorStyle: 'block',
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
    fontSize: readFontSize(),
    lineHeight: 1.12,
    letterSpacing: 0,
    scrollback: 6000,
    smoothScrollDuration: 80,
    theme: {
      background: '#0e1116',
      foreground: '#e6edf3',
      cursor: '#8ab4f8',
      cursorAccent: '#0e1116',
      selectionBackground: 'rgba(138,180,248,0.30)',
      black: '#1b1f27',
      red: '#f28b82',
      green: '#81c995',
      yellow: '#fdd663',
      blue: '#8ab4f8',
      magenta: '#c58af9',
      cyan: '#78d9ec',
      white: '#e6edf3',
      brightBlack: '#5f6b7a',
      brightRed: '#ff9d95',
      brightGreen: '#a5e8b7',
      brightYellow: '#ffe082',
      brightBlue: '#aecbfa',
      brightMagenta: '#d7aefb',
      brightCyan: '#9be7f5',
      brightWhite: '#ffffff',
    },
  });

  var fitAddon = new FitAddon.FitAddon();
  terminal.loadAddon(fitAddon);
  terminal.loadAddon(
    new WebLinksAddon.WebLinksAddon(function (event, uri) {
      openExternal(uri);
    }),
  );
  terminal.open(terminalEl);

  var textarea = terminal.textarea;
  if (textarea) {
    textarea.setAttribute('autocapitalize', 'off');
    textarea.setAttribute('autocomplete', 'off');
    textarea.setAttribute('autocorrect', 'off');
    textarea.setAttribute('spellcheck', 'false');
  }

  var inputQueue = '';
  var inputTimer = 0;
  var inputChain = Promise.resolve();
  var resizeTimer = 0;
  var bootTimer = setTimeout(hideBoot, 3500);
  var firstOutput = false;
  var config = null;
  var openSheetEl = null;

  // ------------------------------------------------------------------ utils
  function readFontSize() {
    var stored = parseInt(localStorage.getItem('gemini.fontSize') || '', 10);
    return stored >= 9 && stored <= 22 ? stored : 13;
  }

  function api(pathname) {
    return (
      pathname +
      (pathname.indexOf('?') === -1 ? '?' : '&') +
      'token=' +
      encodeURIComponent(token)
    );
  }

  function post(pathname, body) {
    return fetch(api(pathname), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
  }

  function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 2200);
  }

  function setStatus(state) {
    statusDot.className = '';
    if (state === 'online') {
      statusDot.classList.add('online');
      statusDot.title = 'Connected';
    } else if (state === 'offline') {
      statusDot.classList.add('offline');
      statusDot.title = 'Disconnected';
    } else {
      statusDot.title = 'Connecting';
    }
  }

  function hideBoot() {
    clearTimeout(bootTimer);
    if (!bootEl.classList.contains('hidden')) {
      bootEl.classList.add('hidden');
      setTimeout(fit, 30);
    }
  }

  function showBoot(message) {
    bootTextEl.textContent = message || 'Starting Gemini CLI…';
    bootEl.classList.remove('hidden');
  }

  function showExited(payload) {
    exitedTextEl.textContent =
      payload && payload.error
        ? String(payload.error)
        : 'The CLI process stopped' +
          (payload && typeof payload.code === 'number'
            ? ' (exit ' + payload.code + ').'
            : '.');
    exitedEl.classList.remove('hidden');
  }

  // ------------------------------------------------------------------ input
  function flushInput() {
    if (!inputQueue) return;
    var data = inputQueue;
    inputQueue = '';
    inputChain = inputChain.then(function () {
      return post('/input', { data: data }).catch(function () {});
    });
  }

  function sendInput(data) {
    if (!data) return;
    inputQueue += data;
    clearTimeout(inputTimer);
    if (data.indexOf('\r') !== -1 || data.indexOf('\n') !== -1) flushInput();
    else inputTimer = setTimeout(flushInput, 12);
  }

  terminal.onData(sendInput);

  // ------------------------------------------------------------------ resize
  function fit() {
    try {
      fitAddon.fit();
    } catch (error) {
      /* ignore */
    }
    scheduleResize();
  }

  function scheduleResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      post('/resize', { cols: terminal.cols, rows: terminal.rows }).catch(
        function () {},
      );
    }, 120);
  }

  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', function () {
    setTimeout(fit, 180);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', function () {
      setTimeout(fit, 120);
    });
  }
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      fit();
    }).observe(terminalEl);
  }

  // ------------------------------------------------------------------ output
  var source = null;
  var reconnectTimer = 0;

  function connect() {
    if (source) {
      try {
        source.close();
      } catch (error) {
        /* ignore */
      }
    }
    setStatus('connecting');
    source = new EventSource(api('/events'));

    source.addEventListener('replay', function (event) {
      try {
        terminal.reset();
        terminal.write(JSON.parse(event.data));
      } catch (error) {
        /* ignore */
      }
    });

    source.addEventListener('ready', function () {
      setStatus('online');
    });

    source.addEventListener('exit', function (event) {
      setStatus('offline');
      var payload = null;
      try {
        payload = JSON.parse(event.data);
      } catch (error) {
        /* ignore */
      }
      showExited(payload);
    });

    source.onopen = function () {
      setStatus('online');
    };
    source.onmessage = function (event) {
      try {
        terminal.write(JSON.parse(event.data));
        if (!firstOutput) {
          firstOutput = true;
          hideBoot();
        }
      } catch (error) {
        /* ignore */
      }
    };
    source.onerror = function () {
      setStatus('offline');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, 2500);
    };
  }

  // ------------------------------------------------------------------ sheets
  function showSheet(el) {
    if (openSheetEl === el) return;
    hideSheet(true);
    openSheetEl = el;
    el.classList.remove('hidden');
    scrimEl.classList.remove('hidden');
    requestAnimationFrame(function () {
      el.classList.add('open');
      scrimEl.classList.add('visible');
    });
  }

  function hideSheet(instant) {
    var el = openSheetEl;
    openSheetEl = null;
    scrimEl.classList.remove('visible');
    if (el) {
      el.classList.remove('open');
      if (instant) el.classList.add('hidden');
      else
        setTimeout(function () {
          if (!el.classList.contains('open')) el.classList.add('hidden');
        }, 220);
    }
    setTimeout(
      function () {
        if (!openSheetEl) scrimEl.classList.add('hidden');
      },
      instant ? 0 : 220,
    );
  }

  function openMenu() {
    showSheet(menuEl);
  }
  function openCommands() {
    showSheet(commandsEl);
  }
  function openSettings() {
    fillSettingsForm();
    showSheet(settingsEl);
  }

  function isSheetOpen() {
    return Boolean(openSheetEl);
  }

  // ------------------------------------------------------------------ actions
  function sendCommand(command) {
    hideSheet();
    terminal.focus();
    sendInput(command + '\r');
  }

  function copyScreen() {
    terminal.selectAll();
    var text = terminal.getSelection();
    terminal.clearSelection();
    hideSheet();
    if (!text) {
      toast('Nothing to copy');
      return;
    }
    if (bridge && bridge.copy) {
      bridge.copy(text);
      toast('Copied');
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () {
          toast('Copied');
        },
        function () {
          toast('Copy failed');
        },
      );
    } else {
      toast('Copy not available');
    }
  }

  function pasteClipboard() {
    hideSheet();
    terminal.focus();
    if (bridge && bridge.getClipboard) {
      var text = bridge.getClipboard();
      if (text) terminal.paste(text);
      else toast('Clipboard is empty');
      return;
    }
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (text) {
        if (text) terminal.paste(text);
      });
    }
  }

  function clearScreen() {
    hideSheet();
    terminal.focus();
    sendInput('\u000c');
  }

  function setFontSize(size) {
    size = Math.max(9, Math.min(22, size));
    terminal.options.fontSize = size;
    localStorage.setItem('gemini.fontSize', String(size));
    fit();
    return size;
  }

  function importFile() {
    hideSheet();
    if (window.AndroidBridge && AndroidBridge.importFile) {
      AndroidBridge.importFile();
    } else {
      toast('File import is only available in the Android app');
    }
  }

  window.__onFileImported = function (name) {
    toast('Imported ' + name + ' into the workspace');
  };

  function restartCli() {
    hideSheet();
    toast('Restarting…');
    if (bridge && bridge.restartApp) {
      bridge.restartApp();
      return;
    }
    post('/restart').catch(function () {});
  }

  function exitApp() {
    hideSheet();
    if (bridge && bridge.exitApp) {
      bridge.exitApp();
      return;
    }
    post('/exit').catch(function () {});
  }

  function openExternal(uri) {
    if (!uri) return;
    if (bridge && bridge.openUrl) {
      bridge.openUrl(uri);
      return;
    }
    window.open(uri, '_blank');
  }

  // ------------------------------------------------------------------ settings
  function readSettings() {
    var defaults = {
      apiKey: '',
      model: 'gemini-3.5-flash-lite',
      approvalMode: 'default',
      fontSize: readFontSize(),
    };
    if (bridge && bridge.getSettings) {
      try {
        return Object.assign(
          defaults,
          JSON.parse(bridge.getSettings() || '{}'),
        );
      } catch (error) {
        /* ignore */
      }
    }
    try {
      return Object.assign(
        defaults,
        JSON.parse(localStorage.getItem('gemini.settings') || '{}'),
      );
    } catch (error) {
      return defaults;
    }
  }

  function fillSettingsForm() {
    var settings = readSettings();
    $('api-key').value = settings.apiKey || '';
    $('model').value = settings.model || '';
    $('approval-mode').value = settings.approvalMode || 'default';
    $('font-size').value = String(settings.fontSize || readFontSize());
    $('font-size-value').textContent = $('font-size').value;
    $('meta-app').textContent =
      (bridge && bridge.getVersion ? bridge.getVersion() : 'web') || 'web';
    $('meta-cli').textContent = (config && config.version) || '–';
    $('meta-node').textContent = (config && config.node) || '–';
    $('meta-workspace').textContent = (config && config.workspace) || '–';
  }

  function saveSettings() {
    var settings = {
      apiKey: $('api-key').value.trim(),
      model: $('model').value.trim(),
      approvalMode: $('approval-mode').value,
      fontSize: setFontSize(parseInt($('font-size').value, 10) || 13),
    };
    localStorage.setItem('gemini.settings', JSON.stringify(settings));
    localStorage.setItem('gemini.onboarded', '1');
    if (bridge && bridge.saveSettings) {
      bridge.saveSettings(JSON.stringify(settings));
      toast('Saved. Restarting…');
      setTimeout(function () {
        bridge.restartApp();
      }, 600);
    } else {
      toast('Saved. Restart the app to apply.');
      hideSheet();
    }
  }

  // ------------------------------------------------------------------ wiring
  $('btn-menu').addEventListener('click', openMenu);
  $('btn-keyboard').addEventListener('click', function () {
    terminal.focus();
  });
  $('commands-back').addEventListener('click', openMenu);
  scrimEl.addEventListener('click', function () {
    hideSheet();
  });

  menuEl.addEventListener('click', function (event) {
    var button = event.target.closest('[data-action]');
    if (!button) return;
    var action = button.getAttribute('data-action');
    if (action === 'new') sendCommand('/clear');
    else if (action === 'commands') openCommands();
    else if (action === 'import') importFile();
    else if (action === 'copy') copyScreen();
    else if (action === 'paste') pasteClipboard();
    else if (action === 'clear') clearScreen();
    else if (action === 'font-dec') {
      setFontSize(terminal.options.fontSize - 1);
      toast('Text size ' + terminal.options.fontSize);
    } else if (action === 'font-inc') {
      setFontSize(terminal.options.fontSize + 1);
      toast('Text size ' + terminal.options.fontSize);
    } else if (action === 'settings') openSettings();
    else if (action === 'restart') restartCli();
    else if (action === 'exit') exitApp();
  });

  commandsEl.addEventListener('click', function (event) {
    var button = event.target.closest('[data-command]');
    if (!button) return;
    sendCommand(button.getAttribute('data-command'));
  });

  $('btn-restart').addEventListener('click', function () {
    exitedEl.classList.add('hidden');
    restartCli();
  });
  $('btn-stay').addEventListener('click', function () {
    exitedEl.classList.add('hidden');
  });

  $('toggle-key').addEventListener('click', function () {
    var input = $('api-key');
    var showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    this.textContent = showing ? 'Show' : 'Hide';
  });

  $('font-size').addEventListener('input', function () {
    $('font-size-value').textContent = this.value;
    setFontSize(parseInt(this.value, 10) || 13);
  });

  $('settings-cancel').addEventListener('click', function () {
    hideSheet();
  });
  $('settings-save').addEventListener('click', saveSettings);

  $('keybar').addEventListener('click', function (event) {
    var button = event.target.closest('[data-key]');
    if (!button) return;
    var key = button.getAttribute('data-key');
    var sequences = {
      esc: '\u001b',
      tab: '\t',
      stab: '\u001b[Z',
      'ctrl-c': '\u0003',
      up: '\u001b[A',
      down: '\u001b[B',
      right: '\u001b[C',
      left: '\u001b[D',
      enter: '\r',
      slash: '/',
    };
    terminal.focus();
    if (sequences[key]) sendInput(sequences[key]);
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && isSheetOpen()) {
      event.preventDefault();
      hideSheet();
    }
  });

  window.__handleBack = function () {
    if (isSheetOpen()) {
      hideSheet();
      return true;
    }
    if (document.activeElement === terminal.textarea) {
      terminal.blur();
      return true;
    }
    return false;
  };

  window.__onNodeExit = function (code) {
    setStatus('offline');
    showExited({ code: typeof code === 'number' ? code : 0 });
  };

  // ------------------------------------------------------------------ boot
  function loadConfig() {
    return fetch(api('/config'))
      .then(function (response) {
        return response.json();
      })
      .then(function (data) {
        config = data;
        menuVersion.textContent = data.version || '';
        brandTitle.textContent =
          'Gemini CLI' + (data.version ? ' ' + data.version.split('-')[0] : '');
        document.title = brandTitle.textContent;
        var settings = readSettings();
        var hasKey = Boolean(data.hasApiKey || settings.apiKey);
        if (!hasKey && !localStorage.getItem('gemini.onboarded')) {
          localStorage.setItem('gemini.onboarded', '1');
          setTimeout(function () {
            showBoot('Add a Gemini API key to get started');
            setTimeout(openSettings, 350);
          }, 900);
        }
      })
      .catch(function () {
        /* ignore */
      });
  }

  fit();
  connect();
  loadConfig();

  window.geminiApp = {
    terminal: terminal,
    send: sendInput,
    fit: fit,
    openMenu: openMenu,
    openSettings: openSettings,
  };
})();
