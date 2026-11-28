/**
 * What the message-fold specs mount: one long reader message in a fresh chat
 * column on the built page.
 */

/**
 * Mount that message, and answer the host contract values the specs read it by.
 *
 * `settled` mounts a durable row holding a message the reader wrote; leaving it out
 * mounts the host's pending steering bubble instead, which carries no flow kind of
 * its own until the turn takes it in.
 */
export async function mountLongMessage(t, { settled = false } = {}) {
  await t.prefs({ chatAnimations: true, motion: 'full', reasoningDisplay: 'continuous' })
  const scroller = t.host('chat.scroller')
  const flow = t.host.attribute('chat.flow')
  const kindAttribute = t.host('chat.user-row')
  const settledKind = settled ? t.host('chat.user-kind') : null
  const pendingAttribute = t.host.attribute('chat.pending-steering')
  const bubbleAttribute = t.host.attribute('chat.message-bubble')
  await t.page.evaluate(([scrollerSelector, flow, kindAttribute, kindValue, pendingAttribute, bubbleAttribute]) => {
    const column = document.createElement('div')
    column.setAttribute(flow, '')
    const row = document.createElement('div')
    if (kindValue === null) row.setAttribute(pendingAttribute, '')
    else row.setAttribute(kindAttribute, kindValue)
    const message = document.createElement('div')
    message.setAttribute(bubbleAttribute, '')
    for (let index = 0; index < 30; index += 1) {
      const line = document.createElement('div')
      line.style.height = '24px'
      line.textContent = `A long message line ${index}`
      message.append(line)
    }
    row.append(message)
    column.append(row)
    document.querySelector(scrollerSelector).prepend(column)
    window.__messageFoldFixture = { column, row, message }
  }, [scroller, flow, kindAttribute, settledKind, pendingAttribute, bubbleAttribute])
  return {
    kindAttribute,
    assistantStepKind: t.host('chat.assistant-step-kind'),
    steeringKind: t.host('chat.steering-kind'),
    streamingAttribute: t.host('chat.streaming-attribute'),
  }
}
