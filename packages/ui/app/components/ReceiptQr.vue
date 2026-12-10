<script setup lang="ts">
import { receiptCheckInLink } from '@hajj/contracts/utils/receiptLink'

/**
 * The receipt's check-in code (v7 §17, §21), drawn in the browser (its content as text if it cannot be). With the ops
 * console's address — `linkBase`, else `NUXT_PUBLIC_OPS_CONSOLE_URL` — the QR is a link to the hotel's front desk with
 * the code after `#`, so a phone camera opens the booking for signed-in staff; without it, the bare code.
 */
const props = defineProps<{ token: string, bookingNo: string, hotelCode: string, linkBase?: string }>()
const { t } = useI18n()
const config = useRuntimeConfig()
const content = computed(() => receiptCheckInLink(props.linkBase || config.public.opsConsoleUrl, props.hotelCode, props.token) ?? props.token)
</script>

<template>
  <figure class="flex flex-col items-center gap-2">
    <QrCode :value="content" :alt="t('receipt.qrAlt', { no: bookingNo })" />
    <figcaption class="text-small text-(--fg-muted)">{{ t('receipt.note') }}</figcaption>
  </figure>
</template>
