// =============================================
// PITCORNER — Feedback & Support System
// Interactive modals for user feedback and developer tips
// =============================================

import { $ } from './utils.js';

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

function ensureOverlay() {
  if (overlay) {
    // The clear-cache dialog narrows this shared modal; restore the normal width for the others
    const shared = document.getElementById('feedback-modal');
    if (shared) shared.style.maxWidth = '580px';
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

      <form id="feedback-form" class="feedback-form">
        <div class="feedback-group">
          <label class="feedback-label">Rating <span style="color:var(--f1-red);">*</span></label>
          <div class="rating-stars" id="feedback-stars">
            <i class="ic ic-star rating-star" data-rating="1"></i>
            <i class="ic ic-star rating-star" data-rating="2"></i>
            <i class="ic ic-star rating-star" data-rating="3"></i>
            <i class="ic ic-star rating-star" data-rating="4"></i>
            <i class="ic ic-star rating-star" data-rating="5"></i>
          </div>
          <div id="fb-rating-error" style="color:var(--f1-red);font-size:0.75rem;margin-top:2px;display:none;font-weight:600;"><i class="ic ic-alert" aria-hidden="true"></i> Please select a star rating.</div>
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
      const ratingErr = document.getElementById('fb-rating-error');
      if (ratingErr) ratingErr.style.display = 'none';
    });
  });

  // Wire form submission
  const form = document.getElementById('feedback-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    // Validate star rating selection
    if (activeRating === 0) {
      const ratingErr = document.getElementById('fb-rating-error');
      if (ratingErr) ratingErr.style.display = 'block';
      return;
    }

    const category = document.getElementById('fb-category').value;
    const message = document.getElementById('fb-message').value.trim();
    const email = document.getElementById('fb-email').value.trim();

    if (!category || !message) return;

    // Show submitting state on the button to prevent duplicate clicks
    const submitBtn = form.querySelector('.feedback-submit-btn');
    const originalBtnHtml = submitBtn.innerHTML;
    submitBtn.disabled = true;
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
      alert('Your feedback could not be sent. Check your connection and try again.');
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
            <span>We use standard browser IndexedDB storage to cache telemetry compiles and API responses, and standard local storage (localStorage) to save your selected active season year. No persistent marketing cookies or third-party advertising cookies are stored on your device.</span>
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

/**
 * Launch the Changelog interactive scrollable timeline modal
 */
export function showChangelogModal() {
  ensureOverlay();
  const modal = document.getElementById('feedback-modal');
  modal.innerHTML = `
    <button class="driver-modal-close" id="fbm-close" aria-label="Close">✕</button>
    <div style="padding: var(--space-xl) var(--space-lg); font-family:'Archivo', sans-serif; position: relative; z-index: 5; max-height: 80vh; display: flex; flex-direction: column;">
      <h2 style="font-weight: 800; font-size: 1.5rem; color: var(--text-primary); margin-bottom: 4px; display:flex; align-items:center; gap:8px;">
        <i class="ic ic-history" aria-hidden="true"></i> PitCorner Changelog
      </h2>
      <p style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 16px;">
        What changed in each version.
      </p>

      <div style="flex: 1; overflow-y: auto; padding-right: 8px;" class="custom-scrollbar">
        <div class="changelog-timeline">

          <!-- v4.3.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v4.3.0 <span class="new-badge">Current</span></div>
              <div class="changelog-date">December 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Driver, team and race driver pop-ups have a new, simpler layout: one page without tabs, with the season or the race in one chart. Full results and more numbers open at the bottom.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Session times are grouped by day, with a countdown to the next session.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Driver photos are sharper and match the season you are viewing, from 2019 on. Many earlier drivers have a photo now too.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag new">New</span>
                <span>3D track: race pages from 2023 on show the circuit with its real hills. Turn it around, ride along, or run any two laps of the weekend against each other.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag new">New</span>
                <span>Title odds in Standings: how likely everyone was to win the title after each round. You can also play the rest of the season yourself.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Title odds in What if now have their own starting round, in the same tab.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Telemetry gaps now follow the official sector times, and laps with frozen speed readings are left out.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag new">New</span>
                <span>Team cars in the team pop-ups and team logos in the Teams standings, from 2019 on.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Older seasons and finished races open much faster, lap times and pit stops included, and no longer run into the data providers’ request limits.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Stand-in drivers, such as Câmara and Hirakawa in 2026, now have their nationality and flag.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>2023 standings now include the points that were missing from Jeddah (Verstappen) and Austin (2nd to 10th).</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Race results from 2011 to 2022 show the real number of pit stops. Where stops or overtakes were never recorded, you see a dash instead of 0.</span>
              </li>
            </ul>
          </div>

          <!-- v4.2.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v4.2.0</div>
              <div class="changelog-date">December 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>What if is rebuilt: every change shows its effect at once, with undo, several saved versions per season, and a strip showing who wins each round.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>What if changes for the whole season: swap two drivers’ cars, sit someone out, make a car faster or slower, team orders, no retirements, grid order, cancelled races and points penalties.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Replay a season from any round, and see title odds from 1,000 simulated seasons.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>More rules to try: most wins takes the title, best results only, pole points, sprint and older points systems.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Clearer texts across the site: plain labels, and messages that say what to do when something can’t load.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>More season highlights in the driver and team pop-ups, such as biggest climb, qualifying against the teammate and best weekend.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>One matching set of icons across the whole site, and no separate icon font to download.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>In What if, retiring a driver now moves everyone behind them up.</span>
              </li>
            </ul>
          </div>

          <!-- v4.1.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v4.1.0</div>
              <div class="changelog-date">December 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Telemetry for every session since 2023: compare any two laps by speed, throttle, brake and gear, see on a track map who was faster where, and replay both laps together.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Lap times and position charts for races since 1996, and pit stops since 2011.</span>
              </li>
            </ul>
          </div>

          <!-- v4.0.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v4.0.0</div>
              <div class="changelog-date">December 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>New look: the home page now opens with TV-style timing towers for drivers and teams, next to the latest and next race.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Simpler to use: clearer names (Races, Compare, What if), fewer boxes, larger buttons and text, and controls that work the same everywhere.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Our own F1 icon set: helmet, car, podium, tyre, grid slots and more.</span>
              </li>
            </ul>
          </div>

          <!-- v3.4.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v3.4.0</div>
              <div class="changelog-date">December 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Much faster loading: seasons from 2023 are prepared in advance, so visitors no longer wait for every race to download.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>No more false champion: a season that is still loading now shows its progress instead of crowning whoever leads so far.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Official points for older seasons: totals now follow the rules of the time, so 1988 correctly goes to Ayrton Senna.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Your picks stay put: opened races, head-to-head pairs and sandbox edits are no longer reset while results load in the background.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Sandbox: opening a race no longer marks it as modified, clearing the cache keeps your edits, and scoring starts from the rules of the selected season.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Mobile: roomier tables, side-by-side head-to-head, a simpler top bar and larger buttons.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Points Tracker: driver labels on every line, dashed lines for teammates, and charts that redraw when you rotate your phone.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Readability: brighter text, visible keyboard focus, and a loading card that no longer covers the menu.</span>
              </li>
            </ul>
          </div>

          <!-- v3.3.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v3.3.0</div>
              <div class="changelog-date">November 8, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Official Starting Grid Tab (Race Detail): Added a dedicated Starting Grid tab in Race Deep-Dive powered by OpenF1 <code>/starting_grid</code> and FIA/Ergast grid records — featuring a staggered 2&times;2 F1 track formation view, Qualifying-vs-Grid penalty &amp; promotion badges, Pit Lane starter callouts, Front-Row Lockout detection, and true post-penalty Grid +/- deltas across Results and Driver Modals.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Live-Session API Lockout Resilience: Added Stale-While-Revalidate IndexedDB cache preservation, an automatic OpenF1 live-session circuit breaker, and compiled season fallback hydration so the entire app stays fast, interactive, and unlocked with cached data while an F1 session is live on track.</span>
              </li>
            </ul>
          </div>

          <!-- v3.2.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v3.2.0</div>
              <div class="changelog-date">November 5, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Driver Profile Modal Overhaul: Redesigned into a high-density segmented telemetry hub (Overview, Qualifying, Sprint, H2H &amp; Badges, and full Season Race Log) with Previous/Next driver arrow navigation, Recent 5-GP Form pills, Finishing Distribution &amp; Streaks, Pole/Front-Row/Racecraft stats, and one-click Constructor &amp; Teammate profile jumping.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Constructor Profile Modal Overhaul: Added Previous/Next constructor switching, Last 5-Weekend Points strip, 1-2 Finishes, Team Poles &amp; Fastest Laps KPIs, stacked Driver Points Share bar, Weekend Points Skyline chart, interactive Driver Roster cards, and a full Round-by-Round Constructor Weekend Matrix.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Race Driver Deep-Dive Modal Overhaul: Upgraded with Previous/Next session driver navigation, accurate Qualifying-derived Starting Grid deltas, Points &amp; Gap KPIs, Session-Purple vs Personal-Best sector badges, Theoretical Optimal Lap &amp; Clean Consistency (&plusmn;&sigma;), Clean Lap Pace Trace canvas chart, Stint Pace &amp; Degradation breakdown, filterable Lap Telemetry table, and On-Track Overtakes Battle feed.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Overtake Lap Number Interpolation: Correlated OpenF1 overtake timestamps against forward/backward interpolated lap timelines so every pass and Peak Action Lap displays accurate lap numbers.</span>
              </li>
            </ul>
          </div>

          <!-- v3.1.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v3.1.0</div>
              <div class="changelog-date">November 4, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Favorite Driver &amp; Team Pinning: Pin your favorite driver and constructor via the navbar picker, standings star buttons, or profile modals — unlocking live spotlight cards in the Command Center, highlighted rows across Standings &amp; Race Telemetry, automatic championship chart inclusion, and smart Head-to-Head preselection.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Enhanced Visual Tyre Stint &amp; Pit Strategy Suite: Upgraded the Race Detail Strategy tab with a lap-scale ruler, pit stop markers, fresh vs scrubbed/used tyre striping, interactive stint pace &amp; degradation hover tooltips, a Fastest Pit Stops Leaderboard, and a Compound Performance Telemetry breakdown.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Full Race Detail Telemetry Overhaul: Upgraded Results (Starting Grid +/- deltas, Biggest Mover badges, Qualifying Q1/Q2/Q3 purple segment highlights, knockout cutoffs &amp; 107% rule), Lap Times (Clean Pace outlier filter, quick-pick presets &amp; Consistency &plusmn; ranking table), Positions (Laps Led distribution strip &amp; Biggest Climber/Dropper KPIs), Overtakes (Overtake King, Net Balance chips &amp; zone filters), and Race Control Incidents (instant search &amp; category filter pills).</span>
              </li>
            </ul>
          </div>

          <!-- v3.0.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v3.0.0 <span class="new-badge" style="background: rgba(46, 204, 113, 0.15); border-color: rgba(46, 204, 113, 0.25); color: #2ecc71;">Major Release</span></div>
              <div class="changelog-date">November 3, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Season Command Center Bento Grid: Complete homepage modernization featuring live/upcoming Grand Prix countdown, latest race podium preview with 1-click analysis, top-3 Drivers and Constructors championship cards with clickable profile modals, and a refined season telemetry KPI strip.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Mobile Quick-Access Navigation Dock: Sleek sticky bottom dock on phones (&lt;900px) with dedicated icons for instantaneous 1-tap switching between Command, Standings, Calendar, H2H, and Sandbox.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Calendar Grid vs Carousel View &amp; Event Filters: Full-season 24-race responsive card grid toggle so users can see the entire season at a glance without side-scrolling, plus quick filters for Completed, Upcoming, and Sprint weekends.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Standings Live Search &amp; View Switcher: Instant search filtering across drivers, teams, and finishing position heatmaps, with a 1-click Table/Heatmap segmented view switcher.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Head-to-Head Duel Cockpit &amp; Teammate Shade Distinction: 1-tap "Swap Drivers" button, battle score banner, and intelligent color contrast shading when comparing teammates who share the same constructor colors.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Universal Modal &amp; Mobile Responsive Polish: Overhauled Driver Profile, Team Profile, Race Schedule, Season Picker, and Feedback modals with a unified frosted-glass telemetry theme; fixed mobile viewport overflow bugs for ultra-clean phone browsing.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>PWA Cache Bump: Upgraded Service Worker cache to v137 for immediate delivery of the complete PitCorner v3.0 experience.</span>
              </li>
            </ul>
          </div>

          <!-- v2.8.5 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.8.5</div>
              <div class="changelog-date">November 3, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Championship Standings After Each Race: Integrated a round-by-round championship scrubber in the Standings tab. Select any completed Grand Prix (e.g. half-season or specific round) to view how the Drivers and Constructors championship tables, points, position changes, sparklines, and heatmaps looked at that exact point in time.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Race-to-Standings Navigation: Added a "Standings After Race" shortcut directly in Race Detail so you can immediately see the updated title battle right after analyzing any Grand Prix.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>PWA Cache Bump: Bumped service worker cache to v134 for immediate seamless delivery of round-by-round standings.</span>
              </li>
            </ul>
          </div>

          <!-- v2.8.1 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.8.1</div>
              <div class="changelog-date">November 2, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Dynamic Reserve Driver Team &amp; Flag Resolution: Fixed stand-in and replacement drivers showing as "Unknown" team when live timing omits constructor metadata; PitCorner now dynamically resolves constructor assignments, team colors, and nationalities across same-weekend sessions, official FIA/Ergast round feeds, and 2-car constructor grid vacancies.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Temporary Reserve &amp; Dropped Driver DNS Bug: Resolved phantom DNS entries on Driver Profile modals for temporary replacement drivers (e.g. Bearman, Lawson) and mid-season dropped drivers across races where they were no longer participating.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>3+ Driver Teams &amp; Mid-Season Driver Swaps: Full multi-team stint support in Driver Profile (chronological team progression and per-stint team colors) and per-driver GP start counts on Team Profile.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Teammate Duel Pairing Accuracy: Fixed 3-driver constructors pairing two drivers who replaced each other and never raced together; Team Profile now pairs and displays head-to-head duels for drivers who actually shared track sessions.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Shared-GP Teammate Comparisons: The Driver Profile "vs Teammate" section now benchmarks drivers across their shared weekends with clear shared-GP badges and accurate shared-stint point and H2H metrics.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>H2H Quick Picks &amp; Alt History Lineups: Enabled H2H quick picks for 3rd drivers and real teammate pairs, and configured Alt History future simulation to initialize grids from the active race lineup rather than historical one-off drivers.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>PWA &amp; Race Cache Bump: Bumped service worker cache to v133 and compiler version to v29 to deliver clean invalidation and automatic re-enrichment of cached sessions.</span>
              </li>
            </ul>
          </div>

          <!-- v2.8.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.8.0</div>
              <div class="changelog-date">November 2, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Championship Possible Finishing Positions: Integrated exact mathematical championship projection logic. Calculates both highest (best) and lowest (worst) possible finishing ranks for every driver and constructor based on remaining GPs, Sprints, era-specific scoring rules, and multi-car slot feasibility.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Standings Possible Column &amp; Overview Bar: Added an active championship overview banner displaying remaining events and maximum available points, along with a "Possible" position range column showing achievable ranks (e.g. P1–P3 with gain/loss deltas, title contention indicators, or locked badges).</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Driver &amp; Team Profile Championship Outlook: Added a dedicated "Possible Championship Finish" card inside driver and team modals detailing points ceilings, visual range spectrum bars, closest targets ahead, and chasers in range.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Mid-Season Driver Swap Tracking: Fixed constructor standings, driver lineup contributions, points progression history, and teammate duels to attribute points and results strictly to the team the driver competed for in each round.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Race Detail Sprint Points &amp; Unclassified DNFs: Corrected Sprint race point allocations (preventing erroneous fastest lap points on sprint sessions) and ensured unclassified retirements in high-attrition races do not receive top-10 points.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Profile Modals &amp; UI Polish: Corrected "victoryies" plural typo, "P—" display on zero-finish drivers, floating-point rounding on half-point totals, inverted teammate average finish bars, canvas sparkline stroke color parsing, and Alt History fastest lap toggle rules.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>PWA Version Bump: Bumped the offline service worker shell cache to v131 to deliver updated features and styles seamlessly to users.</span>
              </li>
            </ul>
          </div>

          <!-- v2.7.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.7.0</div>
              <div class="changelog-date">June 13, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Alternate History Session Copying: Added support to copy the classification of any completed session of the GP weekend (FP1, FP2, FP3, Qualifying, Sprint) when the main GP race is not yet completed.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Editor Footer Copy Dropdown: Integrated a "Copy session order..." dropdown selector directly into the simulated race editor footer, allowing users to copy weekend session classifications during active editing.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Practice Session Classification Engine: Developed personal best-lap time ranking logic that compiles raw lap telemetry from practice sessions (where official session result standouts are not published by the API) to sort and rank drivers.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>PWA Version Bump: Bumped the offline static cache storage shell version to v130 to trigger a clean page refresh on client browsers automatically.</span>
              </li>
            </ul>
          </div>

          <!-- v2.6.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.6.0</div>
              <div class="changelog-date">June 8, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Standings Finishing Heatmap: Added a dedicated "Heatmap" card under the official standings and a standalone "Heatmap" tab in the Alternate History sandbox. Renders a color-coded grid heatmap of finishing positions (P1–P10, P11+, and DNF/DNS/DSQ) for either individual drivers or constructors, colored dynamically by team livery brand palettes with custom micro-animations on hover.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Sandbox Copy Latest Race Order: Added a "Copy Latest Race Order" button to both the upcoming race placeholder and active editor footer in Alternate History, allowing users to quickly initialize simulation inputs using results from the most recent completed session of the same type.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Interactive Chart Analysis: Added driver filtering checklist pills, zoom focus start/end lap dropdowns, and zoom reset buttons to both Lap Times and Position Changes charts in the race details view.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>High-Resolution Enlarge Modal: Added a fullscreen chart viewer modal complete with driver filters, zoom selectors, and keyboard escape closures.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Dynamic Floating Tooltips: Replaced container-absolute tooltips with a viewport-relative fixed global tooltip overlay that adjusts placement dynamically to avoid z-index or overflow clipping issues.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Smart Cache Expiration: Added manual cache clear option for individual race weekends, alongside automatic cache expiration (10-15 minute TTL) for sessions ending less than 24 hours ago.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Dynamic Championship Clinching: Updated mathematical clinching check to count remaining rounds relative to completed/simulated sessions in Sandbox instead of real-world dates. Clinch and Champion row badges now automatically recalculate and display as soon as a driver or constructor locks in the title.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Lifecycle Bugfixes: Resolved critical canvas parentNode replacement crashes when modifying zoom parameters on the active view.</span>
              </li>
            </ul>
          </div>

          <!-- v2.5.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.5.0</div>
              <div class="changelog-date">June 7, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Alternate History Sandbox: Introduced a separate Sandbox view allowing users to reorder finishing positions, edit driver status (Finished, DNF, DNS, DSQ), assign Fastest Lap, and complete future races. Standings, sparklines, and points progression charts are dynamically re-calculated in real-time.</span>
              </li>
            </ul>
          </div>

          <!-- v2.4.2 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.4.2</div>
              <div class="changelog-date">June 6, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Standings Position Indicators: Added green/red position change arrow indicators to standings tables showing how many places a driver or constructor gained or lost compared to the previous GP weekend.</span>
              </li>
            </ul>
          </div>

          <!-- v2.4.1 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.4.1</div>
              <div class="changelog-date">June 6, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Duplicate Driver Standings: Implemented a season-wide master driver registry that resolves acronyms (e.g. 'HAM') across all GP and Qualifying sessions. This prevents duplicate placeholder rows (like 'Driver DRV_44') in the standings table during ongoing weekends when qualifying has completed but the main GP has not.</span>
              </li>
            </ul>
          </div>

          <!-- v2.4.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.4.0</div>
              <div class="changelog-date">June 5, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Ongoing Weekend Deep-Dives: Allowed clicking ongoing/live race weekends in the calendar and dashboard as soon as the first session starts, rather than waiting for Sunday's final Grand Prix to conclude. Defaults details view automatically to the latest completed practice/qualifying session results.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>In-flight Driver Fallbacks: Added automatic driver list recovery. When loading details for an upcoming GP session, the app recovers driver lists from earlier completed sessions (like FP1) on the same weekend, preventing crash errors and blank profiles.</span>
              </li>
            </ul>
          </div>

          <!-- v2.3.2 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.3.2</div>
              <div class="changelog-date">June 3, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Optimized</span>
                <span>Single-Key Compiled Caching: Combined all race and qualifying compiles for a season into a single serialized IndexedDB object, reducing the startup overhead from 48 database queries to a single fast lookup. Eagerly opens database connections in parallel with page loading.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>UI Freeze &amp; Memory Leaks: Refactored cache statistics calculation to use lightweight item counts and browser disk estimation APIs, preventing browser thread lockups and memory crashes caused by JSON-serializing massive telemetry datasets.</span>
              </li>
            </ul>
          </div>

          <!-- v2.3.1 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.3.1</div>
              <div class="changelog-date">June 3, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Parallelized IndexedDB Batch Loading: Implemented a custom 'dbGetMultiple' query helper that fetches all season qualifying and race telemetry in a single batch read transaction. Parallelizing the database lookup eliminates the sequential async/await waterfall latency, restoring the near-instant load speeds of LocalStorage while retaining high capacity limits.</span>
              </li>
            </ul>
          </div>

          <!-- v2.3.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.3.0</div>
              <div class="changelog-date">June 2, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>IndexedDB Storage Cache: Migrated bulk telemetry, standings, and API response caching from LocalStorage to a fully asynchronous IndexedDB storage engine. This resolves browser storage limits (10MB) and enables smooth storing of massive Formula 1 session telemetry.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Championship Points Tracker &amp; Loading Banner: Fixed cold-start database versioning checks to prevent unhandled transaction rejections. The Championship Battle line graph now auto-resets when background data completes compiling, and the live satellite load banner dismisses cleanly.</span>
              </li>
            </ul>
          </div>

          <!-- v2.2.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.2.0</div>
              <div class="changelog-date">June 1, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Weekend Schedule Modal for Future Races: Click any future or incomplete GP card in the calendar or hero banner to open a Weekend Schedule Modal. View all weekend sessions (FP1, FP2, FP3, Qualifying, Sprint, Race) in both your local system timezone and track-local time, complete with a live ticking countdown to the next session! Snaps to estimated approximations with visual warning banners if official schedules aren't yet published.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Unified Completed GP Schedules: Integrated a clean 'View Weekend Schedule' button directly into the stats header for completed races. Open it instantly to inspect the exact historical local and track-local session dates and times of the concluded weekend</span>
              </li>
            </ul>
          </div>

          <!-- v2.1.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.1.0</div>
              <div class="changelog-date">May 31, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Zero-Corruption Historical Standings Engine: Fixed a critical bug in historical Formula 1 seasons standings where driver car numbers fluctuated race-by-race. Re-engineered the standings compiler to dynamically resolve same-season driver acronym conflicts (such as separating Emerson and Wilson Fittipaldi under unique 'FIT' and 'WFI' acronyms) and cleanly format composite surnames (e.g. 'DEA' for Andrea de Adamich), providing duplicate-free standings and correct world champions.</span>
              </li>
            </ul>
          </div>

          <!-- v2.0.1 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.0.1</div>
              <div class="changelog-date">May 31, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Faded Background Flag Watermarks: Integrated driver nationality flag watermarks into the background headers of both the GP Telemetry and the Driver Profile detail modals.</span>
              </li>
            </ul>
          </div>

          <!-- v2.0.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v2.0.0</div>
              <div class="changelog-date">May 31, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Historical Seasons Integration (1950–2022): Integrated the complete community-maintained Jolpi Ergast mirror API, unlocking 73 premium retro Formula 1 seasons. All inaugural to modern years (1950 to 2026) are now fully accessible!</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Exact Historical Points Scoring Rules: Programmed the standings, deep-dive tables, performance sparklines, and head-to-head metrics to respect the exact historical points systems of all 77 F1 seasons (1950–2026), utilizing Ergast's pre-computed verified results to flawlessly handle retro dropped scores, half-points for shortened races, and double-points experiments.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Bulk Historical Loading & Caching: Programmed a highly optimized historical parser that retrieves whole season calendars, qualifiers, races, and sprints in parallel bulk requests, caching compiled data in LocalStorage for lightning-fast, offline-capable loadings under 1s.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Retro-Compatible Standings Engines: Designed retroactive driver number parsers, standard country flags mapping, and robust constructor color generators (curated lists + deterministic HSL hashing) to represent all historical data in our premium cockpit styles with zero frontend visual breaks.</span>
              </li>
            </ul>
          </div>

          <!-- v1.5.2 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.5.2</div>
              <div class="changelog-date">May 29, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Collapsible Competitor Customizer: Wrapped the interactive legend chips in a collapsible Filter Competitors container, keeping the dashboard points tracker extremely clean while offering high-fidelity competitor selection at a single click.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>SEO Favicon & PWA Headers: Compiled and registered a unified high-resolution favicon.ico fallback at the root level, and switched to stable root-relative paths for all favicon and manifest declarations. This complies fully with the official Google Search Favicon Guidelines to guarantee robust crawling and indexing across Google Search mobile/desktop results, as well as fixing iOS home screen bookmarked clips.</span>
              </li>
            </ul>
          </div>
          
          <!-- v1.5.1 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.5.1</div>
              <div class="changelog-date">May 29, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Constructors Graph Toggle: Added a highly interactive, custom capsule selector toggle next to the preset select dropdown to switch seamlessly between Driver and Constructor points progression graphs.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Interactive Legend Chips: Replaced the static text legend with interactive, color-coded buttons that users can click to dynamically toggle individual drivers or constructors on and off the chart.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Chronological Leaders Timeline Sync: Refined the Championship Leader History timeline to automatically sync with the active chart selection, displaying constructor leaders round-by-round when the Constructor tab is selected.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Eliminated Page-Level Viewport Jumps: Redesigned the horizontal calendar auto-scroll to use an instantaneous layout offset shift, ensuring the active/latest race card is centered in the container without triggering browser-level vertical page jumps on load.</span>
              </li>
            </ul>
          </div>

          <!-- v1.5.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.5.0</div>
              <div class="changelog-date">May 29, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Decade Cockpit Season Picker Modal: Implemented a highly premium, visual decade-grouped year chip selector overlay modal, restoring modern season exploration from 2023 to 2026.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Tactile Scrolling Session Pills: Coded horizontal button pills (FP1, FP2, FP3, Quali, Race) inside race weekend detail pages to seamlessly toggle between sessions, replacing the browser dropdown.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Full-Color Flag & Card Backgrounds: Restored beautiful full-color country flag calendar card backdrops with high-brightness animations on completed races and custom vector circuit contours.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Standings Points Duplication: Completely resolved duplicate Sprint points double-counting by segregating GP races and Sprints at the database fetch layer.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Fail-Safe Placeholders & Queue Delays: Integrated is_incomplete: true localStorage caching placeholders for slow sessions and spaced sequential queue delay to 450ms, resolving rate limits.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>2026 Madrid/Barcelona Map Swap & 2025 Sprints 404: Mapped the correct circuit image overlays for 2026 Spanish & Barcelona GPs, and resolved 2025 Sprint session filter errors.</span>
              </li>
            </ul>
          </div>
          
          <!-- v1.4.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.4.0</div>
              <div class="changelog-date">May 28, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Safeguarded API Telemetry Cache: Prevented temporary empty OpenF1 API responses from being cached immutably as complete, allowing PitCorner to recover from rate-limiting outages automatically.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Preliminary Championship Decoupling: Prevented standings calculation engines from prematurely or incorrectly declaring World Champion clinician titles when viewing fast-path cached data or in cases of network-interrupted page loads.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Live Loading Banner Sync: Integrated seamless UI loading banner state changes, notifying the user when syncing background telemetry or experiencing network-related partial-data loads.</span>
              </li>
            </ul>
          </div>

          <!-- v1.3.3 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.3.3</div>
              <div class="changelog-date">May 28, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Qualifying & Practice DNS Inclusion: Ensured registered drivers who did not set a time in qualifying or practice are now fully listed in session results tables as DNS (with 0 laps completed) rather than being completely omitted, resolving season-long qualifying count discrepancies in driver profiles.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Sprint Tab Section Reordering: Reorganized the layout of the driver profile Sprint tab to match the Grand Prix tab ordering — displaying Sprint Qualifying Performance immediately below the primary stats grid, followed by the Sprint Results chart and Sprint Consistency gauges.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Sprint Standing Segregation & Crashes: Cleanly segregated Sprint Qualifying statistics from standard Grand Prix qualifying averages inside driver profiles, and resolved a TypeError standing crash on page startup.</span>
              </li>
            </ul>
          </div>

          <!-- v1.3.2 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.3.2</div>
              <div class="changelog-date">May 28, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Collapsible Laps & Sector Times accordion: Click any driver row to open a deep-dive modal detailing all individual sector times, personal bests, and tyre compound timeline stints.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Qualifying Segment Tags (Q1/Q2/Q3): Precise segment tags next to lap times in driver deep-dives and compiled season-long GP & Sprint Q3 appearances rates.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Qualifying Performance stats: Full season driver profile modals now feature a dedicated section displaying average grid positions and best qualifying results.</span>
              </li>
            </ul>
          </div>

          <!-- v1.3.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.3.0</div>
              <div class="changelog-date">May 28, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>All Weekend Sessions: Browse Practice (FP1, FP2, FP3), Qualifying, Sprint Qualifying, Sprint, and Race results for completed weekends, sorted by fastest lap with gap-to-P1 deltas.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">New</span>
                <span>Segmented Qualifying Results: Automated Q1, Q2, and Q3 elimination segmented tables with driver elimination rankings.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Session-Aware Navigation: Session tabs (Overtakes, Positions) automatically show/hide based on session context, with a sleek full-width selector pill bar.</span>
              </li>
            </ul>
          </div>

          <!-- v1.2.2 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.2.2</div>
              <div class="changelog-date">May 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Eliminated Page-Level Auto-Scrolling: Completely removed annoying window-level scrolling on load and card select.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Collapsible Championship Leader History: Refined the dashboard's Points Tracker card by collapsing the Championship Leader History timeline by default, keeping page layouts extremely clean while adding a sleek, chevron-animated toggle button to show or hide the leadership runs.</span>
              </li>
            </ul>
          </div>

          <!-- v1.2.1 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.2.1</div>
              <div class="changelog-date">May 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Advanced F5 Reload Cache-Bust: Programmed the Service Worker fetch listener to respect browser F5/Ctrl+F5 requests (via <code>event.request.cache</code>). Tapping reload now completely bypasses the local PWA cache to fetch and re-validate resources directly from the network!</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Network-First Navigation: Upgraded primary document requests (like <code>index.html</code>) to use a Network-First strategy, ensuring the latest layout changes are instantly seen when online while maintaining robust offline fallbacks.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Instant PWA Updates: Implemented a service worker update detection and <code>controllerchange</code> auto-reload hook. As soon as a new dashboard version is deployed, the app will automatically synchronize and update in the background, reloading seamlessly to serve the fresh cache on the next visits with zero hard refreshes required!</span>
              </li>
            </ul>
          </div>

          <!-- v1.2.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.2.0</div>
              <div class="changelog-date">May 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Optional Email Follow-Up Field: Users can now optionally enter their email address in the feedback form if they want a direct contact or response from the developer (no promise of response).</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Enhanced Feedback Validation: Upgraded the feedback form to require a category selection, star rating, and message, with sleek error highlights.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Championship Leadership History: Dynamic tracking algorithms compute who led the standings after each individual Grand Prix round.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Interactive Progression Timeline: Added a horizontal scrolling leadership progression capsule bar on the dashboard's Points Tracker card, summarizing exactly which drivers led the title fight and across which rounds.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Modal Leadership Badges: Integrated dynamic "Championship Leader" milestone achievements detailing the exact rounds led when inspecting driver or constructor profiles, complete with range-based list compression (e.g. Rounds 1–3, 5–6) for clean readability!</span>
              </li>
            </ul>
          </div>

          <!-- v1.1.5 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.1.5</div>
              <div class="changelog-date">May 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>World Champion Clinch GP Analytics: Renders a gorgeous gold-glowing champion crown/trophy banner inside the Driver and Constructor profile modals if they have mathematically clinched the title, showing the exact Grand Prix circuit and round number of their championship security.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Standings Champion Clinch Indicator: Added mathematical algorithms to calculate maximum remaining points for active seasons. If the P1 driver or constructor has a points gap strictly greater than remaining points, they are dynamically highlighted with a gold background and a special "Clinched" badge before the season officially finishes!</span>
              </li>
            </ul>
          </div>

          <!-- v1.1.4 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.1.4</div>
              <div class="changelog-date">May 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Standings Champion Highlights: Dynamically detects completed seasons and awards the Driver World Champion and World Constructor Champion with glowing gold row backgrounds, left borders, and custom crown/trophy "Champion" badges!</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Driver Lineup End-of-Season Accuracy: Aggregates driver statistics chronologically to guarantee driver standings and acronyms display their correct end-of-season teams rather than start-of-season replacements.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Mid-Season Driver Swap Constructor Points: Computes and attributes constructor standings points and wins dynamically at the active race level, ensuring that points are allocated only to the constructors that the driver actively represented during their respective stints.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Improved</span>
                <span>Constructor Driver Contributions: Upgraded lineup contributions list to display the exact point splits scored by each driver specifically for that constructor.</span>
              </li>
            </ul>
          </div>

          <!-- v1.1.3 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.1.3</div>
              <div class="changelog-date">May 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Team Points Progression Chart: Renders a canvas line chart depicting constructor points week-by-week.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Reliability Analytics: Displays a calculated team reliability percentage and DNF statistics.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Interactive Teammate Duels: Compares teammates side-by-side on points contributions, best finishes, and GP/Sprint finishing head-to-heads.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Constructor Achievements: New gamified constructor milestone cards rewarding championship leaders, points dominance, and bulletproof reliability.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Sprint Statistics: Segmented toggle tabs in driver profile modal dynamically rendering comprehensive Sprint points, wins, podiums, and metrics.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Sprint Results Chart: Custom chronological bar chart detailing sprint finishing orders (P1–P20, DNF, DNS, DSQ).</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Sprint Achievements: New milestone badges including Sprint Master, Sprint Podium Finisher, Sprint Scorer, and Sprint Dominator.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Sprint Teammate H2H: Direct teammate head-to-head performance ratio for all sprint race sessions.</span>
              </li>
            </ul>
          </div>

          <!-- v1.1.2 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.1.2</div>
              <div class="changelog-date">May 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Resolved caching engine validation issues to guarantee 100% stable offline data persistence and instant season reloads upon manual page refresh (F5).</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Implemented interactive, glassmorphic Planned Features (Roadmap) Modal to display active and future development phases.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Added Roadmap buttons to navigation header and footer layouts, with full responsive alignments.</span>
              </li>
            </ul>
          </div>

          <!-- v1.1.1 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.1.1</div>
              <div class="changelog-date">May 27, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Added global queue-wide backoff cooldown for HTTP 429 rate limits, preventing parallel rate-limiting cascades.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Caching</span>
                <span>Implemented 30-minute transient placeholder caching for failed/incomplete GP compiles to prevent page refresh API hammers.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Telemetry</span>
                <span>Switched from raw crossing calculations to querying OpenF1's official <code>/session_result</code> API endpoint.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Programmatically resolved all post-race administrative time penalties and DSQs, preserving r.status in the compiler.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Resolved fractional values (.7, .3) on points chart Y-axis, displaying clean whole integers.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">UI/UX</span>
                <span>Grouped weekend sessions by meeting, combining Saturday Sprints and Sunday GPs into one timeline round.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Guaranteed 100% chart-standings sync by compiling pointsHistory inside the core standings compiler, eliminating duplicate calculations.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Resolved TypeError crash in Race Detail results rendering by safely parsing gap and pit telemetry as floats.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Season Year selector persistence in LocalStorage, remembering user's active year selection across page refreshes.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Dynamic, glassmorphic hover tooltips on the Points Tracker chart, displaying real-time round scores for each driver.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved" style="background: rgba(155, 89, 182, 0.12); border-color: rgba(155, 89, 182, 0.25); color: #9b59b6;">PWA</span>
                <span>Upgraded Service Worker cache (v4) to a Stale-While-Revalidate strategy, delivering instant, zero-delay F5 page loads.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Performance</span>
                <span>Reduced initial database loading network overhead by querying unified results rather than parsing full lap history logs.</span>
              </li>
            </ul>
          </div>

          <!-- v1.1.0 -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.1.0</div>
              <div class="changelog-date">May 26, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added" style="background: rgba(155, 89, 182, 0.12); border-color: rgba(155, 89, 182, 0.25); color: #9b59b6;">PWA</span>
                <span>Fully installable Progressive Web App (PWA) with manifest configuration and vector maskable icons.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added" style="background: rgba(155, 89, 182, 0.12); border-color: rgba(155, 89, 182, 0.25); color: #9b59b6;">PWA</span>
                <span>Active Service Worker (<code>sw.js</code>) caching static assets (HTML, CSS, JS) for instant off-line startup.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Added physical PNG icon formats to resolve shortcut creation issues on Android browsers.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Branding</span>
                <span>Unified global renaming to <strong>PitCorner</strong> to secure a legally-safe custom brand name.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">UI/UX</span>
                <span>Added top fixed API loading notification banner with sweeps, dismiss trigger, and animated progress indicator.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">UI/UX</span>
                <span>Added floating glassmorphic Back-to-Top scroll action button in the bottom-right corner.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag fixed">Fixed</span>
                <span>Resolved race detail crashes due to missing <code>buildDriverMap</code> and <code>getPointsForPosition</code> imports.</span>
              </li>
            </ul>
          </div>

          <!-- v1.0.0 (Official Launch) -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v1.0.0 🏁 <span>Official Launch</span></div>
              <div class="changelog-date">May 25, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">UI/UX</span>
                <span>First public release! Upgraded F1 flags to clean SVG vector graphics using Flagcdn.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Icons</span>
                <span>Polished visual details across the app using solid, regular, and brand icons from Font Awesome 6.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Star-rating Feedback Form modal with categories and post-submit checkmark animations.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Support Me Coffee Modal with direct links to custom Ko-fi funding accounts.</span>
              </li>
            </ul>
          </div>

          <!-- v0.5.0 (Beta) -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v0.5.0 <span>Beta</span></div>
              <div class="changelog-date">May 12, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Driver Head-to-Head (H2H) comparison tool featuring interactive teammates battles and comparison charts.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Driver Profile highlights and Constructor details overlays showing career summaries and lineups.</span>
              </li>
            </ul>
          </div>

          <!-- v0.4.0 (Beta) -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v0.4.0 <span>Beta</span></div>
              <div class="changelog-date">May 2, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Charts</span>
                <span>Custom canvas-based Position History grid and lap-by-lap interval charts.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">Performance</span>
                <span>Refined lazy-rendering logic to defer heavy chart loads until user expands the Race Deep-Dive tab.</span>
              </li>
            </ul>
          </div>

          <!-- v0.3.0 (Beta) -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v0.3.0 <span>Beta</span></div>
              <div class="changelog-date">April 19, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag improved">Caching</span>
                <span>Implemented local cache persistence engine utilizing browser LocalStorage and dynamic time-to-live logic.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag improved">API</span>
                <span>Structured batch request fetches to query API endpoints in parallel, slashing startup times by over 60%.</span>
              </li>
            </ul>
          </div>

          <!-- v0.2.0 (Beta) -->
          <div class="changelog-card">
            <div class="changelog-header">
              <div class="changelog-version">v0.2.0 <span>Beta</span></div>
              <div class="changelog-date">April 3, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Integrated dynamic year selector support with pre-loaded historical F1 calendar database from 2023 to 2025.</span>
              </li>
              <li class="changelog-item">
                <span class="changelog-tag security">Security</span>
                <span>Added developer sandboxed offline mock data pipelines to prevent running out of live API rate limits during development.</span>
              </li>
            </ul>
          </div>

          <!-- v0.1.0 (Alpha) -->
          <div class="changelog-card" style="margin-bottom: 8px;">
            <div class="changelog-header">
              <div class="changelog-version">v0.1.0 <span>Alpha</span></div>
              <div class="changelog-date">March 20, 2026</div>
            </div>
            <ul class="changelog-list">
              <li class="changelog-item">
                <span class="changelog-tag added">Added</span>
                <span>Initial Alpha Build! Standardized dark carbon-fiber design system frames, standings layouts, and initial OpenF1 hook.</span>
              </li>
            </ul>
          </div>

        </div>
      </div>
    </div>
  `;

  document.getElementById('fbm-close').addEventListener('click', closeModal);
  document.body.style.overflow = 'hidden';
  overlay.classList.add('open');
}

/**
 * Launch the Planned Features (Roadmap) interactive scrollable timeline modal
 */
export function showRoadmapModal() {
  ensureOverlay();
  const modal = document.getElementById('feedback-modal');
  modal.innerHTML = `
    <button class="driver-modal-close" id="fbm-close" aria-label="Close">✕</button>
    <div style="padding: var(--space-xl) var(--space-lg); font-family:'Archivo', sans-serif; position: relative; z-index: 5; max-height: 80vh; display: flex; flex-direction: column;">
      <h2 style="font-weight: 800; font-size: 1.5rem; color: var(--text-primary); margin-bottom: 4px; display:flex; align-items:center; gap:8px;">
        <i class="ic ic-bulb" aria-hidden="true"></i> Planned Features &amp; Ideas
      </h2>
      <p style="font-size: 0.82rem; color: var(--text-secondary); margin-bottom: 16px;">
        What we are working on and what may come later.
      </p>

      <div style="flex: 1; overflow-y: auto; padding-right: 8px;" class="custom-scrollbar">
        <div class="changelog-timeline" style="padding-left: 0; margin-top: 8px;">
          
          <div class="changelog-timeline::before" style="display: none;"></div>
          
          <!-- Section 1: In Progress & Planned -->
          <div class="changelog-card" style="border-left: 3px solid var(--f1-red);">
            <div class="changelog-header" style="margin-bottom: 14px;">
              <div class="changelog-version"><i class="ic ic-list" style="margin-right: 6px;" aria-hidden="true"></i> Now and next</div>
              <div class="changelog-date">Future Roadmap</div>
            </div>
            <ul class="changelog-list" style="gap: 16px;">
              <li class="changelog-item">
                <span class="roadmap-tag progress">Active Work</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">Bug fixes</strong>
                  <span>Fixing problems and making the site faster.</span>
                </div>
              </li>
              <li class="changelog-item">
                <span class="roadmap-tag progress">Active Work</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">More languages</strong>
                  <span>PitCorner in languages other than English.</span>
                </div>
              </li>
              <li class="changelog-item">
                <span class="roadmap-tag planned">Planned</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">More charts</strong>
                  <span>Starting grids, lap time trends and teammates in qualifying.</span>
                </div>
              </li>
              <li class="changelog-item">
                <span class="roadmap-tag planned">Planned</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">Circuit pages</strong>
                  <span>History, overtaking and lap records for each circuit.</span>
                </div>
              </li>
            </ul>
          </div>

          <!-- Section 2: Completed / Released -->
          <div class="changelog-card" style="border-left: 3px solid #2ecc71; margin-top: 20px;">
            <div class="changelog-header" style="margin-bottom: 14px;">
              <div class="changelog-version" style="color: #2ecc71;"><i class="ic ic-done" style="color: #2ecc71; margin-right: 6px;" aria-hidden="true"></i> Completed &amp; Released</div>
              <div class="changelog-date" style="color: #2ecc71;">Done</div>
            </div>
            <ul class="changelog-list" style="gap: 16px;">
              <li class="changelog-item">
                <span class="roadmap-tag completed">Released</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">Favorite driver and team</strong>
                  <span>Pick a driver and team to see them highlighted across the site.</span>
                </div>
              </li>
              <li class="changelog-item">
                <span class="roadmap-tag completed">Released</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">Tyre strategy and race analysis</strong>
                  <span>See every stint, the fastest pit stops and the pace on each tyre.</span>
                </div>
              </li>
              <li class="changelog-item">
                <span class="roadmap-tag completed">Released</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">Every season since 1950</strong>
                  <span>Calendars, results and standings with the points rules of the time.</span>
                </div>
              </li>
            </ul>
          </div>

          <!-- Section 3: Ideas & Backlog -->
          <div class="changelog-card" style="border-left: 3px solid #9b59b6; margin-top: 20px;">
            <div class="changelog-header" style="margin-bottom: 14px;">
              <div class="changelog-version" style="color: #9b59b6;"><i class="ic ic-bulb" style="margin-right: 6px;" aria-hidden="true"></i> Ideas &amp; Backlog</div>
              <div class="changelog-date" style="color: #9b59b6;">Future Backlog</div>
            </div>
            <ul class="changelog-list" style="gap: 16px;">
              <li class="changelog-item">
                <span class="roadmap-tag backlog">Idea</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">Driver careers</strong>
                  <span>Career results, teams and records for each driver.</span>
                </div>
              </li>
              <li class="changelog-item">
                <span class="roadmap-tag backlog">Idea</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">Compare drivers from any era</strong>
                  <span>Put any two drivers in F1 history side by side.</span>
                </div>
              </li>
              <li class="changelog-item">
                <span class="roadmap-tag backlog">Idea</span>
                <div>
                  <strong style="color: var(--text-primary); display: block; font-size: 0.85rem; margin-bottom: 2px;">Detailed track maps</strong>
                  <span>Corners, overtaking zones and speed traps on the map.</span>
                </div>
              </li>
            </ul>
          </div>

        </div>
      </div>
    </div>
  `;

  document.getElementById('fbm-close').addEventListener('click', closeModal);
  document.body.style.overflow = 'hidden';
  overlay.classList.add('open');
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

/**
 * Launch the Clear Cache choice and confirmation modal
 */
export function showClearCacheModal(year, onClearSeason, onClearAll) {
  ensureOverlay();
  const modal = document.getElementById('feedback-modal');
  modal.style.maxWidth = '500px';
  modal.innerHTML = `
    <button class="driver-modal-close" id="fbm-close" aria-label="Close">✕</button>
    <div style="padding: var(--space-xl) var(--space-lg); font-family:'Archivo', sans-serif; position: relative; z-index: 5;">
      <h2 style="font-weight: 800; font-size: 1.5rem; color: var(--text-primary); margin-bottom: 8px; display:flex; align-items:center; gap:10px;">
        <i class="ic ic-trash" aria-hidden="true"></i> Clear saved data
      </h2>
      <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 24px; line-height: 1.5;">
        PitCorner saves results on your device to load faster. Clear them if something looks wrong; they download again when needed.
      </p>

      <div style="display:flex; flex-direction:column; gap:16px;">
        <!-- Option 1: Current Season Only -->
        <div class="cache-option-card" id="clear-season-opt" style="border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: var(--space-md); cursor:pointer; transition: all var(--transition-fast); background: rgba(255,255,255,0.01); box-sizing: border-box;">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom: 6px; flex-wrap: wrap; gap: 8px;">
            <strong style="color: var(--text-primary); font-size: 0.95rem; display:flex; align-items:center; gap:8px;">
              <i class="ic ic-calendar" aria-hidden="true"></i> Only the ${year} season
            </strong>
            <span class="changelog-tag improved" style="margin: 0; padding: 2px 6px; font-size: 0.74rem;">Recommended</span>
          </div>
          <p style="font-size: 0.78rem; color: var(--text-muted); line-height: 1.4; margin: 0;">
            Other seasons stay saved.
          </p>
        </div>

        <!-- Option 2: Full Wiping -->
        <div class="cache-option-card" id="clear-all-opt" style="border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: var(--space-md); cursor:pointer; transition: all var(--transition-fast); background: rgba(255,255,255,0.01); box-sizing: border-box;">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom: 6px;">
            <strong style="color: var(--text-primary); font-size: 0.95rem; display:flex; align-items:center; gap:8px;">
              <i class="ic ic-stack" aria-hidden="true"></i> All seasons
            </strong>
          </div>
          <p style="font-size: 0.78rem; color: var(--text-muted); line-height: 1.4; margin: 0;">
            Everything downloads again, so the next visit is slower. Your What if versions are kept.
          </p>
        </div>
      </div>

      <div style="display:flex; align-items:center; justify-content:flex-end; gap:12px; margin-top: var(--space-xl);">
        <button id="cache-cancel-btn" class="nav-action-btn" style="padding: 10px 18px; font-size: 0.85rem; border-radius: var(--radius-sm); border: 1px solid var(--border-subtle); background:transparent; color: var(--text-secondary); cursor:pointer; font-weight: 600;">
          Cancel
        </button>
      </div>
    </div>
  `;

  const closeBtn = document.getElementById('fbm-close');
  const cancelBtn = document.getElementById('cache-cancel-btn');
  const seasonOpt = document.getElementById('clear-season-opt');
  const allOpt = document.getElementById('clear-all-opt');

  const close = () => {
    closeModal();
  };

  closeBtn.addEventListener('click', close);
  cancelBtn.addEventListener('click', close);

  // Add hover effects dynamically
  [seasonOpt, allOpt].forEach(opt => {
    opt.addEventListener('mouseenter', () => {
      opt.style.borderColor = 'var(--f1-red)';
      opt.style.background = 'rgba(225, 6, 0, 0.03)';
      opt.style.transform = 'translateY(-1px)';
      opt.style.boxShadow = '0 4px 15px rgba(225, 6, 0, 0.08)';
    });
    opt.addEventListener('mouseleave', () => {
      opt.style.borderColor = 'var(--border-subtle)';
      opt.style.background = 'rgba(255,255,255,0.01)';
      opt.style.transform = 'translateY(0)';
      opt.style.boxShadow = 'none';
    });
  });

  seasonOpt.addEventListener('click', () => {
    close();
    onClearSeason();
  });

  allOpt.addEventListener('click', () => {
    close();
    onClearAll();
  });

  document.body.style.overflow = 'hidden';
  overlay.classList.add('open');
}
