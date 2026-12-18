<script setup>
import { apiReleases } from '../shared/api-changelog.mjs'
</script>

<template>
  <main class="public-main changelog">
    <header class="changelog-heading">
      <div>
        <h1>版本紀錄</h1>
        <p>API 更新與串接調整，依發布日期排列。</p>
      </div>
    </header>
    <ol class="release-list" aria-label="API 版本，由新到舊">
      <li v-for="(release, index) in apiReleases" :key="release.version">
        <article class="surface article release-entry" :id="'v' + release.version">
          <header class="release-meta">
            <a :href="'#v' + release.version" class="text-link"><code>v{{ release.version }}</code></a>
            <time :datetime="release.date">{{ release.date }}</time>
            <span v-if="index === 0">目前版本</span>
          </header>
          <h2>{{ release.title }}</h2>
          <ul class="release-changes">
            <li v-for="change in release.changes" :key="change">{{ change }}</li>
          </ul>
          <aside v-if="release.migration" class="release-migration">
            <h3>串接調整</h3>
            <p>{{ release.migration }}</p>
          </aside>
        </article>
      </li>
    </ol>
  </main>
</template>
