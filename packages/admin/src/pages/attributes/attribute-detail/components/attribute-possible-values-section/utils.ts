export async function deletePossibleValue({
  confirm,
  deleteValue,
  onSuccess,
  onInUse,
  onError,
}: {
  confirm: () => Promise<boolean>
  deleteValue: () => Promise<unknown>
  onSuccess: () => void
  onInUse: () => void
  onError: (message: string) => void
}) {
  const confirmed = await confirm()
  if (!confirmed) return

  try {
    await deleteValue()
    onSuccess()
  } catch (err: any) {
    const isInUse = err?.message?.includes("can't be deleted")

    if (isInUse) {
      onInUse()
    } else {
      onError(err?.message)
    }
  }
}
