# 独立脚本

从用户工作区执行，替换技能目录和所有示例数据，输出到新路径。`si_probe.py`、`extract_si_figures.py` 需要 PyMuPDF，`crop_subfigures.py` 需要 Pillow。安装依赖时在隔离环境运行 `python -m pip install -r "<技能目录>/requirements.txt"`。没有图像任务时可跳过。

```bash
# 证据：建立来源清单，检查证据表
python "<技能目录>/scripts/evidence_tools.py" inventory ./sources --out ./work/sources.json
python "<技能目录>/scripts/evidence_tools.py" check ./work/evidence.json --root ./sources --out ./work/check.json

# SI：在有文字层的 SI 里定向搜索参数，提取附图或整页预览
python "<技能目录>/scripts/si_probe.py" ./sources/paper-SI.pdf --search "TEOA,xenon,Hubbard"
python "<技能目录>/scripts/extract_si_figures.py" ./sources/paper-SI.pdf --out-dir ./images/SI

# 把复合大图按面板切开
python "<技能目录>/scripts/crop_subfigures.py" ./images/master_fig.png --out-dir ./images/subfigures --spec-json ./crops.json

# 把性能数据写进 Benchmark 表
python "<技能目录>/scripts/benchmark_collector.py" add ./benchmarks.csv --json-entry '{"doi":"...","condition_id":"420nm","activity_rate":"10.7","activity_unit":"mmol g-1 h-1","source":"SI p.4 Table S1"}'
```

使用时注意：

- `extract_si_figures.py` 的输出清单里，`extraction_mode` 区分 `embedded_image`（嵌入位图）和 `page_render`（整页渲染）。同页的几个图号可能共用一张整页图，不代表每张图都单独分离出来了。扫描件的题注要先 OCR，提取结果都要回原页核对。
- `benchmark_collector.py` 用 `record_id` 或“DOI/引用键 + `condition_id`”定位记录，只更新显式给出的字段；传空字符串或 JSON `null` 表示清空该字段。没有标识的旧记录只有在论文唯一匹配时才会更新；匹配含糊时脚本会报错并列出候选，按候选补上标识即可，它不会自动合并历史数据。
- 来源清单记录相对路径和文件哈希；证据表要你读完后自己填，脚本不会生成科学结论。源文件变了，要回去重读相关证据，而不是只更新哈希。

## 容易读错的地方

这些是材料和化学文献里最常见的过度解读：

- DFT 算出来稳定 ≠ 实验上能合成出来。
- PL 猝灭 ≠ 载流子有效分离（也可能是非辐射复合增强）。
- 加牺牲剂产氢 ≠ 无牺牲剂的全解水。
- 机理示意图是作者的解释，不是独立的验证实验。
- 新材料和性能提升同时出现，只说明相关，不自动说明因果。
- 最佳样品、单次测试和平均性能是三回事，别互相替代。

精读时可以写“对本课题的启发”和下一步验证建议，但措辞上要让读者分得清：哪些是文献已经证实的，哪些是研究假设，哪些是你建议做的实验。
