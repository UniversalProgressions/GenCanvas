- ./no-metadata.jpg 没有原数据信息
- ./tensorart-download.jpg 从 TensorArt 网页下载，生成参数已被站点剥离。注意：vendored 样本里品牌原生的 tensorart.png 是可以读出的，所以是下载流程剥离的，不是格式问题。

- ./02216-378126113.avif 由 Forge-neo 2.29 直接导出为 AVIF。

  **重要：这张图确实带着完整的生成参数，只是我们读不到。**
  参数在 AVIF 的 Exif UserComment 里，按 UTF-16 编码，内容与 PNG/WebP 的 `parameters`
  完全同格式。用 `strings -el 02216-378126113.avif` 可以看到全文：

      Steps: 32, Sampler: ER SDE, Schedule type: Beta, CFG scale: 4, Shift: 3,
      Seed: 378126113, Size: 832x1216, Model: anima_aestheticV11,
      Model hash: 3c1868387a, Module 1: qwen_image_vae, Module 2: anima_baseV10_txt,
      RNG: CPU, Beta schedule alpha: 0.6, Beta schedule beta: 0.6, Version: neo-2.29

  所以 `status: "unsupported"` 是诚实的（我们确实没读），但它**不是"没有元数据"**。
  如果以后支持 AVIF，这张就是验收样本 —— 修好后它应该变成 `parsed`。
