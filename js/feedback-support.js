// =============================================
// PITCORNER — Feedback & Support System
// Interactive modals for user feedback and developer tips
// =============================================

import { $ } from './utils.js';
import { ask } from './ask.js';
import { esc } from './profile-modal.js';
import { CHANGELOG, ROADMAP } from './changelog.js';

let overlay = null;
let activeRating = 0;

// Safe static configurations for public-safe endpoints
// PitCorner utilizes a private Cloudflare Worker API at https://api.pitcorner.com/feedback
// to securely forward feedback emails without exposing private email credentials or keys.
const FEEDBACK_CONFIG = {
  // Your custom Cloudflare Worker endpoint (or local mock in dev)
  apiUrl: window.PITCORNER_FEEDBACK_API_URL || 'https://api.pitcorner.com/feedback',
  // Legacy Formspree token fallback (set to '' or a token)
  formspreeId: window.PITCORNER_FEEDBACK_FORMSPREE_ID || ''
};

/** Three letters or digits at least, so spaces and invisible characters don't count. The feedback Worker checks the same. */
const hasWords = text => (text.match(/[\p{L}\p{N}]/gu) || []).length >= 3;

function ensureOverlay() {
  if (overlay) {
    return overlay;
  }
  overlay = document.getElementById('feedback-modal-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'driver-modal-overlay';
    overlay.id = 'feedback-modal-overlay';
    overlay.innerHTML = '<div class="driver-modal" id="feedback-modal" style="max-width: 580px; box-shadow: var(--shadow-glow);"></div>';
    document.body.appendChild(overlay);
  }

  // Close on backdrop click
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  // Close on Escape key press
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.classList.contains('open')) closeModal();
  });

  return overlay;
}

function closeModal() {
  if (overlay) {
    overlay.classList.remove('open');
    document.body.style.overflow = '';
  }
}

/**
 * Launch the Support Me brand selection modal
 */
export function showSupportModal() {
  ensureOverlay();
  const modal = document.getElementById('feedback-modal');
  modal.innerHTML = `
    <button class="driver-modal-close" id="fbm-close" aria-label="Close">✕</button>
    <div style="padding: var(--space-2xl) var(--space-lg); text-align: center; font-family:'Archivo', sans-serif; position: relative; z-index: 5;">
      <div class="success-checkmark-circle" style="background: rgba(225, 6, 0, 0.08); border-color: var(--f1-red); color: var(--f1-red); margin: 0 auto 20px auto; box-shadow: 0 0 25px rgba(225, 6, 0, 0.15);">
        <i class="ic ic-mug" aria-hidden="true"></i>
      </div>
      <h2 style="font-weight: 800; font-size: 1.6rem; color: var(--text-primary); margin-bottom: 12px;">Support PitCorner</h2>
      <p style="font-size: 0.88rem; color: var(--text-secondary); max-width: 420px; margin: 0 auto 16px auto; line-height: 1.6;">
        PitCorner is completely free and always will be. If you're enjoying it and feel like buying me a coffee, it genuinely means the world.
      </p>
      <p style="font-size: 0.78rem; color: var(--text-muted); max-width: 380px; margin: 0 auto 24px auto; line-height: 1.5;">
        No pressure at all — using the app and sharing it with fellow fans is more than enough. 🏁
      </p>
      <a href="https://ko-fi.com/professorstankleton" target="_blank" rel="noopener noreferrer" id="fbm-kofi-btn" class="feedback-submit-btn" style="display: inline-flex; align-items: center; gap: 8px; text-decoration: none; margin-top: 6px;">
        <i class="ic ic-mug" aria-hidden="true"></i> Buy Me a Coffee on Ko-fi
      </a>
    </div>
  `;

  document.getElementById('fbm-close').addEventListener('click', closeModal);
  document.getElementById('fbm-kofi-btn').addEventListener('click', () => {
    showSupportToast('Ko-fi');
    setTimeout(() => closeModal(), 600);
  });

  document.body.style.overflow = 'hidden';
  overlay.classList.add('open');
}

/**
 * Launch the Send Feedback interactive form modal
 */
export function showFeedbackModal() {
  ensureOverlay();
  const modal = document.getElementById('feedback-modal');
  activeRating = 0;

  modal.innerHTML = `
    <button class="driver-modal-close" id="fbm-close" aria-label="Close">✕</button>
    <div style="padding: var(--space-xl) var(--space-lg); font-family:'Archivo', sans-serif; position: relative; z-index: 5;">
      <h2 style="font-weight: 800; font-size: 1.5rem; color: var(--text-primary); margin-bottom: 4px; display:flex; align-items:center; gap:8px;">
        <i class="ic ic-chat" aria-hidden="true"></i> Send Feedback
      </h2>
      <p style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 20px;">
        Found a bug or missing something? Tell us.
      </p>

      <form id="feedback-form" class="feedback-form" novalidate>
        <div class="feedback-group">
          <label class="feedback-label">Rating <span style="color:var(--f1-red);">*</span></label>
          <div class="rating-stars" id="feedback-stars">
            <i class="ic ic-star rating-star" data-rating="1"></i>
            <i class="ic ic-star rating-star" data-rating="2"></i>
            <i class="ic ic-star rating-star" data-rating="3"></i>
            <i class="ic ic-star rating-star" data-rating="4"></i>
            <i class="ic ic-star rating-star" data-rating="5"></i>
          </div>
        </div>

        <div class="feedback-group">
          <label class="feedback-label" for="fb-category">Category <span style="color:var(--f1-red);">*</span></label>
          <select id="fb-category" class="feedback-select" required>
            <option value="">Select a category...</option>
            <option value="Bug">Bug Report</option>
            <option value="Feature">Feature Request</option>
            <option value="UIUX">Design or usability</option>
            <option value="Praise">Praise</option>
          </select>
        </div>

        <div class="feedback-group">
          <label class="feedback-label" for="fb-message">Message <span style="color:var(--f1-red);">*</span></label>
          <textarea id="fb-message" maxlength="4000" class="feedback-textarea" placeholder="What happened, or what would you like?" required></textarea>
        </div>

        <div class="feedback-group">
          <label class="feedback-label" for="fb-email">Email Address <span style="color:var(--text-muted);text-transform:none;font-size:0.74rem;font-weight:normal;">(Optional — for follow-ups)</span></label>
          <input type="email" id="fb-email" maxlength="254" class="feedback-input" placeholder="name@example.com">
          <span style="display:block; font-size:0.74rem; color:var(--text-muted); margin-top:4px; line-height:1.3;"><i class="ic ic-info" style="color:var(--f1-red); margin-right:3px;" aria-hidden="true"></i> Only used to reply to this feedback.</span>
        </div>

        <div class="feedback-group" style="margin-top: 14px;">
          <label class="feedback-checkbox-label" style="display:flex; align-items:flex-start; gap:8px; font-size:0.78rem; color:var(--text-secondary); cursor:pointer; line-height:1.4; user-select:none;">
            <input type="checkbox" id="fb-privacy-consent" style="margin-top:2px; accent-color:var(--f1-red);" required>
            <span>I agree to the <a href="#" id="fb-form-privacy-link" style="color:var(--f1-red); text-decoration:none; font-weight:600; border-bottom:1px dashed var(--f1-red); padding-bottom:1px;">Privacy Policy</a> and to sending this feedback.</span>
          </label>
        </div>

        <button type="submit" class="feedback-submit-btn">
          <i class="ic ic-send" aria-hidden="true"></i> Submit Feedback
        </button>
      </form>
    </div>
  `;

  document.getElementById('fbm-close').addEventListener('click', closeModal);

  const privacyLink = document.getElementById('fb-form-privacy-link');
  if (privacyLink) {
    privacyLink.addEventListener('click', (e) => {
      e.preventDefault();
      showPrivacyModal();
    });
  }

  // Wire Star Rating Interaction
  const starsContainer = document.getElementById('feedback-stars');
  const stars = Array.from(starsContainer.querySelectorAll('.rating-star'));

  stars.forEach(star => {
    // Highlight stars on hover
    star.addEventListener('mouseenter', () => {
      const rating = parseInt(star.dataset.rating);
      highlightStars(stars, rating);
    });

    // Reset highlight on mouseleave (revert to clicked state)
    star.addEventListener('mouseleave', () => {
      highlightStars(stars, activeRating);
    });

    // Lock rating on click
    star.addEventListener('click', () => {
      activeRating = parseInt(star.dataset.rating);
      highlightStars(stars, activeRating);
      clearError(starsContainer);
    });
  });

  // Wire form submission. Problems are written under the field they belong to.
  const form = document.getElementById('feedback-form');
  const clearError = field => {
    const group = field.closest('.feedback-group') || field.parentElement;
    group.querySelector('.fb-error')?.remove();
    field.removeAttribute('aria-invalid');
  };
  const showError = (field, text) => {
    clearError(field);
    const note = document.createElement('p');
    note.className = 'fb-error';
    note.setAttribute('role', 'alert');
    note.textContent = text;
    (field.closest('.feedback-group') || field.parentElement).append(note);
    if (field.matches('input, select, textarea')) field.setAttribute('aria-invalid', 'true');
  };
  form.addEventListener('input', e => clearError(e.target));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const field = id => document.getElementById(id);
    const problems = [
      [starsContainer, !activeRating, 'Choose a rating.'],
      [field('fb-category'), !field('fb-category').value, 'Choose a category.'],
      [field('fb-message'), !hasWords(field('fb-message').value), 'Write a few words.'],
      [field('fb-email'), !field('fb-email').validity.valid, 'This does not look like an email address. Correct it or leave it empty.'],
      [field('fb-privacy-consent'), !field('fb-privacy-consent').checked, 'Tick this box to send your feedback.']
    ].filter(([el, wrong, text]) => {
      if (wrong) showError(el, text);
      else clearError(el);
      return wrong;
    });
    if (problems.length) {
      problems[0][0].focus();
      problems[0][0].closest('.feedback-group').scrollIntoView({ block: 'nearest' });
      return;
    }

    const category = document.getElementById('fb-category').value;
    const message = document.getElementById('fb-message').value.trim();
    const email = document.getElementById('fb-email').value.trim();

    // Show submitting state on the button to prevent duplicate clicks
    const submitBtn = form.querySelector('.feedback-submit-btn');
    const originalBtnHtml = submitBtn.innerHTML;
    submitBtn.disabled = true;
    form.querySelector('.fb-unsent')?.remove();
    submitBtn.innerHTML = '<i class="ic ic-spinner ic-spin" style="margin-right: 6px;" aria-hidden="true"></i>Sending...';

    const payload = {
      rating: activeRating,
      category: category,
      message: message,
      email: email || undefined
    };

    let sentSuccessfully = true;
    const isProdApi = FEEDBACK_CONFIG.apiUrl && !FEEDBACK_CONFIG.apiUrl.includes('localhost') && FEEDBACK_CONFIG.apiUrl !== 'https://api.pitcorner.com/feedback';

    if (FEEDBACK_CONFIG.apiUrl && (isProdApi || !FEEDBACK_CONFIG.formspreeId)) {
      // Send securely to your custom Cloudflare Worker API
      try {
        const response = await fetch(FEEDBACK_CONFIG.apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(payload)
        });
        if (!response.ok) {
          throw new Error(`Cloudflare Worker returned status: ${response.status}`);
        }
      } catch (err) {
        console.error('[Feedback] Cloudflare Worker submission failed:', err);
        sentSuccessfully = false;
      }
    } else if (FEEDBACK_CONFIG.formspreeId) {
      // Send asynchronously to Formspree fallback
      try {
        const response = await fetch(`https://formspree.io/f/${FEEDBACK_CONFIG.formspreeId}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          },
          body: JSON.stringify(payload)
        });
        if (!response.ok) {
          throw new Error(`Formspree returned status: ${response.status}`);
        }
      } catch (err) {
        console.error('[Feedback] Formspree fallback submission failed:', err);
        sentSuccessfully = false;
      }
    } else {
      // Safe development fallback: log mock submission to console and LocalStorage
      console.log('[Feedback Mock Submission] (Configure apiUrl in FEEDBACK_CONFIG):', payload);
      const mockList = JSON.parse(localStorage.getItem('pitcorner_feedback') || '[]');
      mockList.push({ timestamp: new Date().toISOString(), ...payload });
      localStorage.setItem('pitcorner_feedback', JSON.stringify(mockList));
    }

    if (sentSuccessfully) {
      // Transition form to success animation!
      modal.innerHTML = `
        <div class="feedback-success-overlay">
          <div class="success-checkmark-circle">
            <i class="ic ic-check" aria-hidden="true"></i>
          </div>
          <h2 style="font-family:'Archivo', sans-serif; font-weight: 800; font-size: 1.5rem; color: var(--text-primary); margin-bottom: 8px;">Feedback sent</h2>
          <p style="font-size: 0.85rem; color: var(--text-secondary); max-width: 340px; line-height: 1.5; margin: 0 auto;">
            Thank you. We read every message.
          </p>
        </div>
      `;

      // Auto-close after 2.5 seconds
      setTimeout(() => {
        closeModal();
      }, 2500);
    } else {
      // Graceful error recovery: restore button so user can retry
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalBtnHtml;
      submitBtn.insertAdjacentHTML('beforebegin', '<p class="fb-error fb-unsent" role="alert">Your feedback could not be sent. What you wrote is still here. Check your connection and try again.</p>');
      form.querySelector('.fb-unsent').scrollIntoView({ block: 'nearest' });
    }
  });

  document.body.style.overflow = 'hidden';
  overlay.classList.add('open');
}

/**
 * Color stars dynamically based on ratings selection
 */
function highlightStars(stars, rating) {
  stars.forEach(s => {
    const sRating = parseInt(s.dataset.rating);
    if (sRating <= rating) {
      s.classList.remove('ic-star');
      s.classList.add('ic-starred', 'active');
    } else {
      s.classList.remove('ic-starred', 'active');
      s.classList.add('ic-star');
    }
  });
}

/**
 * Show a sleek carbon-fiber heart notification toast when clicking a support card
 */
function showSupportToast(platform) {
  const toast = document.createElement('div');
  toast.style.cssText = `
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%) translateY(50px);
    background: rgba(20, 20, 32, 0.95);
    border: 1px solid var(--border-accent);
    box-shadow: var(--shadow-glow);
    padding: 12px 24px;
    border-radius: 100px;
    color: var(--text-primary);
    font-family: 'Archivo', sans-serif;
    font-size: 0.82rem;
    font-weight: 600;
    z-index: 3000;
    opacity: 0;
    transition: all 400ms var(--ease-out);
    display: flex;
    align-items: center;
    gap: 8px;
    pointer-events: none;
  `;
  toast.innerHTML = `<i class="ic ic-heart" style="color: var(--f1-red); animation: pulse 1.5s infinite;" aria-hidden="true"></i> Thank you! Opening ${platform}...`;
  document.body.appendChild(toast);

  // Transition in
  requestAnimationFrame(() => {
    toast.style.opacity = '1';
    toast.style.transform = 'translateX(-50%) translateY(0)';
  });

  // Transition out and clean up
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(-50%) translateY(-20px)';
    setTimeout(() => toast.remove(), 400);
  }, 3500);
}

/**
 * Launch the Privacy Policy interactive modal
 */
export function showPrivacyModal() {
  ensureOverlay();
  const modal = document.getElementById('feedback-modal');
  modal.style.maxWidth = '580px';
  modal.innerHTML = `
    <button class="driver-modal-close" id="fbm-close" aria-label="Close">✕</button>
    <div style="padding: var(--space-xl) var(--space-lg); font-family:'Archivo', sans-serif; position: relative; z-index: 5; max-height: 80vh; display: flex; flex-direction: column;">
      <h2 style="font-weight: 800; font-size: 1.5rem; color: var(--text-primary); margin-bottom: 4px; display:flex; align-items:center; gap:10px;">
        <i class="ic ic-shield" aria-hidden="true"></i> Privacy Policy
      </h2>
      <p style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 20px;">
        Last updated: June 2, 2026 • We respect your privacy and never sell your personal data.
      </p>

      <div style="flex: 1; overflow-y: auto; padding-right: 8px; font-size: 0.84rem; color: var(--text-secondary); line-height: 1.6;" class="custom-scrollbar">
        <div style="display:flex; flex-direction:column; gap:16px;">
          
          <div>
            <strong style="color: var(--text-primary); display:block; font-size: 0.95rem; margin-bottom: 4px;">1. Transparency First</strong>
            <span>PitCorner is a completely free, open-source dashboard designed by F1 fans, for F1 fans. We do not track you, show ads, or require any registration to access F1 season analytics.</span>
          </div>

          <div>
            <strong style="color: var(--text-primary); display:block; font-size: 0.95rem; margin-bottom: 4px;">2. Telemetry and F1 Data</strong>
            <span>All championship standings, practice/qualifying/race results, strategy statistics, and lap timeline visualizations are compiled directly in your browser. This data is pulled from the official public <a href="https://openf1.org" target="_blank" rel="noopener" style="color: var(--f1-red); text-decoration: none; font-weight:600;">OpenF1 API</a> (for modern seasons 2023+) and the community-maintained <a href="https://api.jolpi.ca/ergast/" target="_blank" rel="noopener" style="color: var(--f1-red); text-decoration: none; font-weight:600;">Jolpi Ergast F1 API mirror</a> (for historical seasons 1950–2022), and cached locally on your device (using IndexedDB) to keep startup times high and API server loads low. We do not store or track your viewing history.</span>
          </div>

          <div>
            <strong style="color: var(--text-primary); display:block; font-size: 0.95rem; margin-bottom: 4px;">3. Feedback Form Data</strong>
            <span>If you decide to fill out the <strong>Send Feedback</strong> form to report a bug or request a feature, the following data is transmitted:
              <ul style="margin: 6px 0 0 16px; padding: 0; list-style-type: disc; display:flex; flex-direction:column; gap:4px;">
                <li>Your selected star rating and category (Bug, Feature, UI/UX, Praise).</li>
                <li>Your written feedback message.</li>
                <li><strong>Optional Email Address:</strong> Provided strictly at your discretion if you want the developer to follow up regarding your report.</li>
              </ul>
            </span>
          </div>

          <div>
            <strong style="color: var(--text-primary); display:block; font-size: 0.95rem; margin-bottom: 4px;">4. Secure Transmission</strong>
            <span>Feedback submissions are encrypted and transmitted securely via HTTPS to our private Cloudflare Worker API at <code>https://api.pitcorner.com/feedback</code> (or a secure Formspree endpoint fallback). We implement strict security measures to protect this data. We will never sell, lease, or share your email address with third parties. It is used solely for developer communications.</span>
          </div>

          <div>
            <strong style="color: var(--text-primary); display:block; font-size: 0.95rem; margin-bottom: 4px;">5. Local Device Storage</strong>
            <span>We use standard browser IndexedDB storage to cache telemetry compiles and API responses, and standard local storage (localStorage) to save your selected season, your favorites, and your results and predictions in the games. No persistent marketing cookies or third-party advertising cookies are stored on your device.</span>
          </div>

          <div>
            <strong style="color: var(--text-primary); display:block; font-size: 0.95rem; margin-bottom: 4px;">6. Support &amp; Donations</strong>
            <span>Our "Support Me" donation modal utilizes a secure external link to Ko-fi. PitCorner does not process or see any payment information. Financial transactions are conducted entirely under Ko-fi's secure payment processors and privacy policies.</span>
          </div>

          <div>
            <strong style="color: var(--text-primary); display:block; font-size: 0.95rem; margin-bottom: 4px;">7. Data Deletion Requests</strong>
            <span>If you previously provided your email via the feedback form and wish to have it deleted from our records, simply submit a new feedback request or contact us directly. We will wipe your email from our logs immediately.</span>
          </div>

        </div>
      </div>
    </div>
  `;

  document.getElementById('fbm-close').addEventListener('click', closeModal);
  document.body.style.overflow = 'hidden';
  overlay.classList.add('open');
}

/** Pop-up with a heading and a scrolling list */
function showList(title, body) {
  ensureOverlay();
  const modal = document.getElementById('feedback-modal');
  modal.innerHTML = `
    <button class="driver-modal-close" id="fbm-close" aria-label="Close">✕</button>
    <div class="nl"><h2>${title}</h2>${body}</div>`;
  document.getElementById('fbm-close').addEventListener('click', closeModal);
  document.body.style.overflow = 'hidden';
  overlay.classList.add('open');
  modal.scrollTop = 0;
}

/** The latest version is open, older ones unfold */
export function showChangelogModal() {
  const entry = ([version, date, lines], i) => `
    <details${i ? '' : ' open'}>
      <summary><b>${version.slice(1)}</b><span>${date}</span><i class="ic ic-chevdown" aria-hidden="true"></i></summary>
      <ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
    </details>`;
  const recent = CHANGELOG.findIndex(([version]) => version < 'v4');
  showList('What changed', `${CHANGELOG.slice(0, recent).map(entry).join('')}
    <details><summary><b>Older versions</b><i class="ic ic-chevdown" aria-hidden="true"></i></summary>
      <div>${CHANGELOG.slice(recent).map((v, i) => entry(v, i + 1)).join('')}</div></details>`);
}

export function showRoadmapModal() {
  showList('What comes next', ROADMAP.map(([heading, items]) => `
    <h3>${heading}</h3>
    <dl>${items.map(([title, text]) => `<div><dt>${title}</dt><dd>${text}</dd></div>`).join('')}</dl>`).join(''));
}

/**
 * Wire the feedback and support links and buttons globally
 */
export function initFeedbackSupport() {
  const navClBtn = document.getElementById('nav-changelog-btn');
  const footerClBtn = document.getElementById('footer-changelog-btn');
  const navRmBtn = document.getElementById('nav-roadmap-btn');
  const footerRmBtn = document.getElementById('footer-roadmap-btn');
  const footerFbBtn = document.getElementById('footer-feedback-btn');
  const footerSpBtn = document.getElementById('footer-support-btn');
  const footerPrBtn = document.getElementById('footer-privacy-btn');

  const triggerChangelog = () => showChangelogModal();
  const triggerRoadmap = () => showRoadmapModal();
  const triggerPrivacy = () => showPrivacyModal();

  if (navClBtn) {
    navClBtn.addEventListener('click', triggerChangelog);
  }

  if (footerClBtn) {
    footerClBtn.addEventListener('click', triggerChangelog);
  }

  if (navRmBtn) {
    navRmBtn.addEventListener('click', triggerRoadmap);
  }

  if (footerRmBtn) {
    footerRmBtn.addEventListener('click', triggerRoadmap);
  }

  if (footerFbBtn) {
    footerFbBtn.addEventListener('click', () => {
      showFeedbackModal();
    });
  }

  if (footerSpBtn) {
    footerSpBtn.addEventListener('click', () => {
      showSupportModal();
    });
  }

  if (footerPrBtn) {
    footerPrBtn.addEventListener('click', triggerPrivacy);
  }
}

/** Asks which saved data to clear */
export async function showClearCacheModal(year, onClearSeason, onClearAll) {
  const choice = await ask({
    title: 'Clear saved data',
    text: 'PitCorner saves results on your device to load faster. Clear them if something looks wrong; they download again when needed.',
    options: [
      { value: 'season', label: `Only the ${year} season`, note: 'Usually enough. Other seasons stay saved.' },
      { value: 'all', label: 'All seasons', note: 'Everything downloads again, so the next visit is slower. Your What if versions are kept.' }
    ]
  });
  if (choice === 'season') onClearSeason();
  else if (choice === 'all') onClearAll();
}
