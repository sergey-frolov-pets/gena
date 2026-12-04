<script setup lang="ts">
/**
 * Верх композера в защищённом режиме: панель имени + ряд ⟨N⟩/кнопок.
 *
 * Вынесено из ChatView, чтобы высота оболочки и слоты nav не разъезжались
 * с разметкой чата. События панелей пробрасываются наружу без логики щита.
 */
import TokenNamePanel from "@/ui/components/TokenNamePanel.vue";
import PrivacyHitNav from "@/ui/components/PrivacyHitNav.vue";
import ComposerTokenBar from "@/ui/components/ComposerTokenBar.vue";

defineProps<{
  panelActive: boolean;
  panelValue: string;
  panelName: string;
  row1: readonly string[];
  row2: readonly string[];
  hints: readonly string[];
  ignored: boolean;
  tokenized: boolean;
  matchCount: number;
  openHitCount: number;
  activeOpenIndex: number;
  pickOpen: boolean;
  viewValues: boolean;
}>();

const emit = defineEmits<{
  "update:panelName": [name: string];
  confirm: [name: string, scope: "one" | "all"];
  ignore: [];
  restore: [];
  untokenize: [];
  close: [];
  prev: [];
  next: [];
  dictionary: [];
  togglePick: [];
  toggleValues: [];
  exit: [];
}>();
</script>

<template>
  <div class="privacy-composer-chrome">
    <TokenNamePanel
      :active="panelActive"
      :value="panelValue"
      :name="panelName"
      :row1="row1"
      :row2="row2"
      :hints="hints"
      :ignored="ignored"
      :tokenized="tokenized"
      :match-count="matchCount"
      @update:name="emit('update:panelName', $event)"
      @confirm="(name, scope) => emit('confirm', name, scope)"
      @ignore="emit('ignore')"
      @restore="emit('restore')"
      @untokenize="emit('untokenize')"
      @close="emit('close')"
    />
    <div class="chat-panel__token-row">
      <PrivacyHitNav
        :count="openHitCount"
        :index="activeOpenIndex"
        @prev="emit('prev')"
        @next="emit('next')"
      />
      <ComposerTokenBar
        :inline="true"
        :pick-open="pickOpen"
        :view-values="viewValues"
        @dictionary="emit('dictionary')"
        @toggle-pick="emit('togglePick')"
        @toggle-values="emit('toggleValues')"
        @exit="emit('exit')"
      />
    </div>
  </div>
</template>

<style scoped>
.privacy-composer-chrome {
  display: flex;
  flex-direction: column;
  min-width: 0;
  /* Подсказки имени и absolute token-row не должны обрезаться оболочкой. */
  overflow: visible;
}
</style>
