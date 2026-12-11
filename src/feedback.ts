export function feedbackMessage(wallet: { connecting: boolean; error: string; notice: string }) {
  return (wallet.connecting ? 'finish connecting in the joyid window.' : wallet.error || wallet.notice).toLowerCase()
}

export function feedbackDuration(message: string) {
  // Allow roughly 20 characters per second, with a three-second minimum.
  return Math.max(3000, message.length * 50)
}
