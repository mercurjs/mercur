import { describe, expect, test, vi } from "vitest"

import { deletePossibleValue } from "../utils"

describe("deletePossibleValue", () => {
  test("does not call deleteValue when confirmation is cancelled", async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    const deleteValue = vi.fn()
    const onSuccess = vi.fn()
    const onInUse = vi.fn()
    const onError = vi.fn()

    await deletePossibleValue({
      confirm,
      deleteValue,
      onSuccess,
      onInUse,
      onError,
    })

    expect(confirm).toHaveBeenCalledOnce()
    expect(deleteValue).not.toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onInUse).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  test("calls deleteValue and onSuccess when confirmed", async () => {
    const confirm = vi.fn().mockResolvedValue(true)
    const deleteValue = vi.fn().mockResolvedValue({})
    const onSuccess = vi.fn()
    const onInUse = vi.fn()
    const onError = vi.fn()

    await deletePossibleValue({
      confirm,
      deleteValue,
      onSuccess,
      onInUse,
      onError,
    })

    expect(deleteValue).toHaveBeenCalledOnce()
    expect(onSuccess).toHaveBeenCalledOnce()
    expect(onInUse).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  test("calls onInUse when deleteValue fails because value is in use", async () => {
    const confirm = vi.fn().mockResolvedValue(true)
    const deleteValue = vi
      .fn()
      .mockRejectedValue(new Error("Value Linen can't be deleted because it is in use"))
    const onSuccess = vi.fn()
    const onInUse = vi.fn()
    const onError = vi.fn()

    await deletePossibleValue({
      confirm,
      deleteValue,
      onSuccess,
      onInUse,
      onError,
    })

    expect(onInUse).toHaveBeenCalledOnce()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  test("calls onError with error message for other failures", async () => {
    const confirm = vi.fn().mockResolvedValue(true)
    const deleteValue = vi.fn().mockRejectedValue(new Error("Request failed"))
    const onSuccess = vi.fn()
    const onInUse = vi.fn()
    const onError = vi.fn()

    await deletePossibleValue({
      confirm,
      deleteValue,
      onSuccess,
      onInUse,
      onError,
    })

    expect(onError).toHaveBeenCalledWith("Request failed")
    expect(onInUse).not.toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
