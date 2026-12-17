<template>
  <textarea
    class="code-editor-textarea"
    :value="value"
    :readonly="readOnly"
    spellcheck="false"
    @input="emit('change', $event.target.value)"
  />
</template>

<script setup>
defineProps({
  value: { type: String, default: '' },
  language: { type: String, default: 'json' },
  readOnly: { type: Boolean, default: false },
})

const emit = defineEmits(['change'])
</script>

<style scoped>
.code-editor-textarea {
  width: 100%;
  min-height: 180px;
  padding: 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.35);
  color: inherit;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
  outline: none;
}
</style>
