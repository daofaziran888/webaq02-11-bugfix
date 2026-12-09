<template>
  <Overview v-if="!route.moduleKey" />
  <WorkbenchView v-else-if="isKnownModule" :moduleKey="route.moduleKey" />
  <section v-else class="page">
    <header class="page-head">
      <div>
        <h2>未知模块</h2>
        <p class="page-desc">地址里的模块名没有登记，可从左侧目录进入已有台账。</p>
      </div>
    </header>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { MODULE_BY_KEY } from '@/data/modules'
import { route } from '@/router'
import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'

const isKnownModule = computed(() => MODULE_BY_KEY.has(route.moduleKey))
</script>
