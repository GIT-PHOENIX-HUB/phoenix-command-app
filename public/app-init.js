// Runs before the app is drawn. A separate file, because the page's security
// policy allows no inline scripts.
(function () {
  var root = document.documentElement;
  var saved = null;
  try {
    saved = localStorage.getItem('phoenix-lang');
    root.dataset.display = localStorage.getItem('phoenix-display') || 'auto';
  } catch (error) {
    console.warn('Saved choices could not be read', error);
  }
  var spanish = saved ? saved === 'es' : /^es/i.test(navigator.language || '');
  root.lang = spanish ? 'es' : 'en';

  var WORDS = {
    en: {
      title: 'Put Phoenix on your home screen',
      steps: 'In Safari, tap Share, then Add to Home Screen.',
      close: 'Got it'
    },
    es: {
      title: 'Pon Phoenix en tu pantalla de inicio',
      steps: 'En Safari, toca Compartir y luego Agregar a inicio.',
      close: 'Entendido'
    }
  };

  function showInstallHint() {
    var apple = /iphone|ipad|ipod/i.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    if (!apple || installed || localStorage.getItem('phoenix_install_hint_dismissed') === '1') return;

    var words = WORDS[root.lang] || WORDS.en;
    var hint = document.createElement('div');
    hint.className = 'install-hint';
    hint.setAttribute('role', 'note');
    var text = document.createElement('p');
    var title = document.createElement('strong');
    title.textContent = words.title;
    text.append(title, document.createElement('br'), words.steps);
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn btn-dark';
    close.textContent = words.close;
    close.addEventListener('click', function () {
      localStorage.setItem('phoenix_install_hint_dismissed', '1');
      hint.hidden = true;
    });
    hint.append(text, close);
    // Above the app and in the page's flow, so it never covers the clock buttons.
    document.body.prepend(hint);
  }

  window.addEventListener('load', function () {
    showInstallHint();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(function (error) {
        console.warn('The app will not open without a signal', error);
      });
    }
  });
})();
