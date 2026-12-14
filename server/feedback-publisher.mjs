export function feedbackPublisher({ store, github, logger }) {
  let active
  let closing = false
  let retryTimer

  async function drain() {
    for (let index = 0; index < 12 && !closing; index++) {
      const item = store.claimFeedback()
      if (!item) return
      const { id, lease } = item
      try {
        const number = await github.publish(item)
        if (!store.completeFeedback({ id, lease, number })) logger.warn('Feedback publication lease changed')
      } catch {
        store.retryFeedback({ id, lease })
        logger.warn('Feedback issue publication will be retried')
      }
    }
  }

  function kick() {
    if (closing || active) return active
    active = drain().catch(() => {
      logger.error('Feedback publisher failed')
    }).finally(() => { active = undefined })
    return active
  }

  return {
    start() {
      retryTimer = setInterval(kick, 15_000).unref()
      kick()
    },
    async close() {
      closing = true
      clearInterval(retryTimer)
      await active
    },
    async waitForReceipt(id, initial) {
      if (initial.issue_number !== null) return initial
      const publication = kick()
      let timer
      const deadline = new Promise((resolve) => { timer = setTimeout(resolve, 2_500).unref() })
      try { await Promise.race([publication, deadline]) }
      finally { clearTimeout(timer) }
      return store.feedbackReceipt(id) ?? initial
    },
  }
}
