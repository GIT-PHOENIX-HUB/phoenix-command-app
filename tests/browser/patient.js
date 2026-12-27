// The older walks press as soon as a button is there, faster than any hand. For a second after the clock's buttons came
// on the screen, or changed, or were uncovered, the app takes no press and shows them pale. A walk that is about
// something else waits that second out, as a worker does who sees them.

/** The browser, with pages on which every press waits until no button is pale. */
export const patient = (browser) => ({
  newContext: async (options) => {
    const context = await browser.newContext(options);
    context.on('page', (page) => { void page.addLocatorHandler(page.locator('.settling').first(), async () => undefined).catch(() => undefined); });
    return context;
  },
  contexts: () => browser.contexts(),
  close: () => browser.close(),
});
