// =============================================
// PITCORNER — Our own question window, used instead of the browser's pop-ups
// =============================================

/**
 * Asks something and waits for the answer.
 * Resolves with the chosen option's value, or null if the visitor cancels, presses Escape,
 * clicks outside or goes to another page.
 * @param {{ title: string, text: string, no?: string,
 *   options: { value: any, label: string, note?: string, danger?: boolean }[] }} question
 *   With notes, options are listed as large choices; without, they are buttons next to Cancel.
 */
export function ask({ title, text, options, no = 'Cancel' }) {
  const box = document.createElement('dialog');
  box.className = 'ask';
  box.setAttribute('aria-labelledby', 'ask-title');
  box.setAttribute('aria-describedby', 'ask-text');
  const listed = options.some(o => o.note);
  box.innerHTML = `
    <h2 id="ask-title"></h2>
    <p id="ask-text"></p>
    ${listed ? '<div class="ask-list"></div>' : ''}
    <div class="ask-foot"><button type="button" class="ask-no"></button></div>`;
  // Titles can hold text the visitor typed, so nothing goes in as HTML
  box.querySelector('h2').textContent = title;
  box.querySelector('p').textContent = text;
  box.querySelector('.ask-no').textContent = no;

  return new Promise(resolve => {
    let answer = null;
    const cancel = () => box.close();
    for (const { value, label, note, danger } of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = danger ? 'is-danger' : '';
      const name = document.createElement(note ? 'strong' : 'span');
      name.textContent = label;
      button.append(name);
      if (note) button.append(Object.assign(document.createElement('small'), { textContent: note }));
      button.onclick = () => { answer = value; box.close(); };
      box.querySelector(listed ? '.ask-list' : '.ask-foot').append(button);
    }
    box.querySelector('.ask-no').onclick = cancel;

    // Only a press that starts outside closes it, so selecting text and letting go outside does not
    box.onpointerdown = e => {
      const r = box.getBoundingClientRect();
      if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) cancel();
    };
    // Keys belong to this window, not to the page or a window below
    box.onkeydown = e => e.stopPropagation();
    window.addEventListener('pitcorner:page', cancel);
    box.onclose = () => {
      window.removeEventListener('pitcorner:page', cancel);
      box.remove();
      resolve(answer);
    };

    document.body.append(box);
    box.showModal();
    box.querySelector('.ask-no').focus({ focusVisible: false });
  });
}
