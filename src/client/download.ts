/** Saves text as a JSON file in the user's downloads. */
export function downloadJson(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  // Safari still reads the URL after the click, so do not revoke it right away.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
