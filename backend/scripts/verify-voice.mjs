import assert from 'node:assert/strict';

// Only the browser speech APIs are simulated. The signed-in chat, MCP tools,
// database, review and approval run through the same app as the account test.
export async function verifyVoice({ page, button, press, field, fits }) {
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        window.mic = this;
      }
      abort() {
        window.mic = null;
      }
    };
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        speak(utterance) {
          window.playback = utterance.text;
        },
        cancel() {
          window.playback = null;
        },
      },
    });
  });
  await page.reload();
  const messages = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/genie/chat'))
      messages.push(request.postDataJSON());
  });
  const draft = field('Your food request');
  const speak = async (transcript) => {
    const count = messages.length;
    await press(button('Speak'));
    await page.getByText(/Listening…/).waitFor();
    await page.evaluate(
      (text) =>
        window.mic.onresult({
          results: [{ isFinal: true, 0: { transcript: text } }],
        }),
      transcript,
    );
    await button('Speak').waitFor();
    assert.equal(await draft.inputValue(), transcript);
    assert.equal(messages.length, count);
  };
  await speak('Find idli');
  await draft.fill('Find idli under 600');
  await press(button('Send'));
  const chat = page.getByRole('log', { name: 'Conversation' });
  await chat.getByRole('list', { name: 'Dish suggestions' }).waitFor();
  assert.deepEqual(messages, [{ message: 'Find idli under 600' }]);
  const listen = button('Listen');
  await listen.waitFor();
  // A tap scrolls the control into view automatically. Check before tapping.
  await page.waitForFunction(() => {
    const log = document.querySelector('[role="log"]');
    const control = [...log.querySelectorAll('button')].find(
      (b) => b.textContent === 'Listen',
    );
    if (!control) return false;
    const rect = control.getBoundingClientRect();
    const bounds = log.getBoundingClientRect();
    return (
      rect.top >= bounds.top &&
      rect.bottom <= bounds.bottom &&
      rect.bottom <= innerHeight
    );
  });
  await press(listen);
  assert.match(
    await page.evaluate(() => window.playback),
    /Option 2\. Idli Sambar .*286 rupees\. \d+ minutes/,
  );
  await press(button('Stop'));
  assert.equal(await page.evaluate(() => window.playback), null);
  await fits();

  await speak('Second one');
  await press(button('Send'));
  await button('Place order · ₹286').waitFor();
  await press(button('Listen').last());
  assert.match(await page.evaluate(() => window.playback), /Total 286 rupees/);
  await speak('Make it two');
  assert.equal(await page.evaluate(() => window.playback), null);
  await press(button('Send'));
  await button('Place order · ₹572').waitFor();
  await speak('Yes.');
  assert.equal(await button('Send').isDisabled(), true);
  await draft.press('Enter');
  assert.equal(messages.length, 3);
  await button('Place order · ₹572').waitFor();
  await fits();

  await draft.clear();
  await press(button('Speak'));
  await page.evaluate(() => window.mic.onerror({ error: 'not-allowed' }));
  await page.getByText(/Microphone access denied/).waitFor();
  await draft.pressSequentially('yes');
  await press(button('Send'));
  await chat.getByText('Live', { exact: true }).waitFor();
  assert.equal(messages.length, 4);
  assert.equal(messages[3].message, 'yes');
  assert.ok(messages[3].reply_to);
  const state = await page.evaluate(async () =>
    (await fetch('/api/genie/history')).json(),
  );
  assert.equal(state.pending, null);
  assert.equal(
    state.turns.filter((turn) => turn.status === 'PLACED').length,
    1,
  );
  assert.equal(state.cart.total, 0);
  await fits();
}
