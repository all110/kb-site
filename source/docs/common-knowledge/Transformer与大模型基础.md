# Transformer 与大模型基础

> **定位**：把 Transformer 的结构、训练与推理、常见变体、长上下文优化和微调方法串成一条线，作为大模型相关面试的通用底座。
> **不覆盖**：具体业务 Agent 的工程实现（见 [通用知识-Agent工程与RAG](../yondata/通用知识-Agent工程与RAG.md)）；某一家的私有模型细节。
> **资料说明**：内容整理自原始论文与公开技术博客（来源见文末），公式与结论以原论文为准；写于 2026-12。

---

## 一、一句话理解

Transformer 用**自注意力**替代循环/卷积，让序列中任意两个位置直接交互，因此可以高度并行训练；代价是注意力对序列长度是平方复杂度，长上下文和推理显存成为主要工程问题。

## 二、整体结构

原始 Transformer（Vaswani et al., 2017）是 **encoder-decoder**：

```text
输入 → Embedding + 位置编码
     → N × [Multi-Head Self-Attention → Add&Norm → FFN → Add&Norm]   （Encoder）
     → N × [Masked Self-Attention → Add&Norm → Cross-Attention → Add&Norm → FFN → Add&Norm]（Decoder）
     → Linear → Softmax → 输出概率
```

三种主流架构：

| 架构 | 代表 | 注意力 | 适合 |
|---|---|---|---|
| 仅 Encoder | BERT、RoBERTa、DeBERTa | 双向 | 理解类：分类、抽取、检索 |
| 仅 Decoder | GPT、LLaMA、Qwen、DeepSeek | 因果（单向） | 生成类：对话、续写、代码 |
| Encoder-Decoder | T5、BART、mT5 | 双向 + 交叉注意力 | 翻译、摘要、seq2seq |

## 三、Self-Attention

### 3.1 公式

每个 token 的表示线性投影成三个向量：

- Query（Q）：我在找什么；
- Key（K）：我能提供什么；
- Value（V）：我实际携带的信息。

```text
Attention(Q, K, V) = softmax(QKᵀ / √d_k) V
```

- `QKᵀ` 计算两两相关性，得到 `n × n` 的注意力分数；
- 除以 `√d_k` 防止点积随维度变大而方差过大、softmax 饱和；
- softmax 归一化后对 V 加权求和。

### 3.2 掩码

- **Padding mask**：忽略补齐的无效 token；
- **Causal mask**：Decoder 自回归时只能看当前位置及之前，把未来位置的分数置为 `-∞`。

### 3.3 复杂度

- 时间 `O(n²·d)`，空间 `O(n² + n·d)`（每层）；
- 序列翻倍，注意力计算大约变 4 倍——这是长上下文的核心瓶颈。

## 四、Multi-Head Attention

把 `d_model` 拆成 `h` 个头，每个头在 `d_k = d_model / h` 的子空间里独立做注意力，再拼接后线性变换：

```text
head_i = Attention(QW_i^Q, KW_i^K, VW_i^V)
MultiHead(Q,K,V) = Concat(head_1, …, head_h) W^O
```

- 不同头可以关注不同模式（局部/全局、语法/语义、不同位置关系）；
- 总计算量与单头相近（因为每头维度变小），但表达力更强；
- 头数不是越多越好，需要和 `d_model`、数据量匹配。

## 五、位置编码

自注意力本身没有顺序概念，必须显式注入位置信息。

| 方式 | 做法 | 特点 |
|---|---|---|
| 正弦位置编码 | 不同频率的 sin/cos 叠加 | 原论文方案，可外推到未见长度（有限） |
| 可学习位置嵌入 | 每个位置一个可训练向量 | BERT/GPT 早期常用，受最大长度限制 |
| 相对位置编码 | 编码 token 间相对距离 | 更适合长序列与长依赖 |
| **RoPE** | 按位置旋转 Q/K 向量 | LLaMA/Qwen 等主流，具备相对位置性质，可做长度外推 |
| ALiBi | 按距离给注意力加线性偏置 | 简单，外推性好 |

RoPE 的要点：把 Q/K 按二维子空间旋转，旋转角与绝对位置成正比，点积结果只依赖相对位置；长上下文时常用位置插值（PI）、NTK 缩放、YaRN 等方法扩展。

## 六、FFN、残差与归一化

- **FFN**：两层线性 + 激活（ReLU/GELU/SwiGLU），中间维度通常是 `4 × d_model`（LLaMA 用 SwiGLU 后约 `8/3 × d_model`）；负责逐 token 的非线性变换；
- **残差连接**：缓解深层梯度消失，让信息直通；
- **LayerNorm**：对每个 token 的特征维归一化；**RMSNorm** 去掉均值中心化，只按均方根缩放，计算更省，LLaMA 系常用；
- **Pre-LN vs Post-LN**：原论文是 Post-LN（子层后再归一化），深层训练不稳定；Pre-LN（先归一化再进子层）更稳，是现代大模型默认。

## 七、训练目标

| 架构 | 目标 | 说明 |
|---|---|---|
| Encoder（BERT） | MLM + NSP | 随机遮 15% token 预测，双向上下文 |
| Decoder（GPT） | 因果语言建模（CLM） | 预测下一个 token，teacher forcing |
| Encoder-Decoder（T5） | Span corruption / seq2seq | 输入损坏片段，输出还原 |

训练工程要点：

- AdamW + warmup + 余弦/线性衰减；
- 混合精度（bf16/fp16）+ 梯度累积 + 梯度裁剪；
- 分布式：数据并行（DP）、张量并行（TP）、流水并行（PP）、ZeRO/FSDP 分片优化器状态与参数；
- **Scaling Law**：损失随参数量、数据量、算力呈幂律下降；Chinchilla 给出「约 20 tokens / 参数」的 compute-optimal 比例，但推理成本会推动「小模型多数据」的过训练策略。

## 八、推理与解码

### 8.1 两阶段

- **Prefill**：一次性处理输入 prompt，计算所有位置的 K/V，算力密集；
- **Decode**：逐 token 生成，每步只算新 token，显存带宽密集。

### 8.2 KV Cache

自回归生成时缓存历史 token 的 K/V，避免重复计算：

```text
KV cache ≈ 2 × layers × heads × head_dim × seq_len × batch × bytes
```

- 长上下文 + 大 batch 时 KV cache 往往比模型权重还占显存；
- 优化：**MQA**（所有头共享一份 K/V）、**GQA**（分组共享）、PagedAttention/vLLM（分页管理 KV，连续批处理）、量化 KV cache。

### 8.3 解码策略

| 策略 | 特点 |
|---|---|
| Greedy | 每步取最大概率，确定但容易重复 |
| Beam Search | 保留多个候选，质量好但成本高、多样性差 |
| Temperature | 调整分布尖锐度，>1 更随机，<1 更确定 |
| Top-k | 只在概率最高的 k 个里采样 |
| Top-p（nucleus） | 累积概率达到 p 的最小集合里采样，常用 |
| 重复惩罚 | 降低已出现 token 的概率，缓解复读 |

## 九、长上下文与高效注意力

### 9.1 复杂度瓶颈

标准注意力对 `n` 是平方复杂度，长上下文面临计算与显存双重压力。主要路线：

- **精确但更省 IO**：FlashAttention 用分块（tiling）+ 重计算（recompute）减少 HBM 读写，不近似、结果精确，显著提速并降显存；FlashAttention-2/3 继续优化并行与 Hopper；
- **稀疏/局部注意力**：滑动窗口、块稀疏、Longformer/BigBird；
- **线性/低秩近似**：Linformer、Performer、Linear Attention；
- **状态空间模型**：Mamba 等，线性复杂度，和 Transformer 混合使用；
- **位置外推**：RoPE 插值/NTK/YaRN、ALiBi，让模型在训练长度之外仍可用。

### 9.2 长上下文不是免费的

- 注意力分数会被大量无关 token 稀释（"lost in the middle"）；
- KV cache 线性增长，吞吐下降；
- 需要专门的长上下文评测（检索、多跳、长文摘要），不能只看困惑度。

## 十、常见变体与生态

- **BERT 系**：MLM 预训练 + 微调，适合分类/抽取/向量检索；RoBERTa 去掉 NSP、动态 mask、更多数据；DeBERTa 用解耦注意力；
- **GPT/LLaMA 系**：Decoder-only，Pre-LN/RMSNorm、SwiGLU、RoPE、GQA 是现代配方；Qwen/DeepSeek 等在数据、MoE、长上下文上继续演进；
- **T5/UL2**：统一的 text-to-text 框架，Encoder-Decoder；
- **MoE**：每层多个专家，Router 选 top-k 激活（Switch Transformer），总参数大但单 token 计算量小；难点是负载均衡、通信和训练稳定性；
- **多模态**：视觉/语音编码器 + 投影层接入 LLM，或原生多模态训练。

## 十一、微调与对齐

### 11.1 全量微调 vs PEFT

- 全量微调：更新所有参数，效果上限高，但显存/存储成本大，容易灾难性遗忘；
- **LoRA**：冻结原权重，给线性层加低秩增量 `W' = W + BA`，只训练 `A (r×k)`、`B (d×r)`，可训练参数约 `r(d+k)`；`α/r` 控制缩放，推理时可合并回原权重；
- **QLoRA**：基座 4-bit 量化 + LoRA，进一步降显存；
- Prefix/Prompt Tuning、Adapter：其他 PEFT 路线。

### 11.2 对齐

- **SFT**：用指令数据监督微调；
- **RLHF**：训练奖励模型 + PPO 优化人类偏好；
- **DPO**：直接用偏好对优化，省掉奖励模型与 RL 循环，工程更简单；
- 评测：能力基准 + 人工偏好 + 安全性/幻觉评估，注意数据污染。

## 十二、显存与工程估算

训练显存大致由四部分组成：

```text
模型参数 + 梯度 + 优化器状态（Adam 约 2×参数）+ 激活值
```

- 混合精度下每个参数约 2 字节，Adam 状态约 8~12 字节/参数；
- 激活值随 batch × seq × layers 增长，可用梯度检查点（checkpointing）用算力换显存；
- 推理显存 = 权重 + KV cache + 临时缓冲；
- 常用框架：PyTorch、DeepSpeed、Megatron-LM、FSDP（训练）；vLLM、TensorRT-LLM、SGLang（推理）。

## 十三、常见面试题（快问快答）

1. **为什么除以 √d_k？** 控制点积方差，避免 softmax 饱和与梯度消失。
2. **Self-Attention 为什么要 Q/K/V？** 分离「查询、索引、内容」，让匹配与取信息解耦。
3. **多头的作用？** 不同子空间捕捉不同关系，增强表达力。
4. **Transformer 为什么能并行？** 训练时所有位置一次算完，没有 RNN 的时序依赖。
5. **位置编码有哪些？** 正弦、可学习、相对、RoPE、ALiBi。
6. **Pre-LN 和 Post-LN 区别？** Pre-LN 先归一化再进子层，深层更稳。
7. **KV cache 是什么？** 缓存历史 K/V，避免 decode 重复计算，显存随序列线性增长。
8. **MQA/GQA 解决什么？** 减少 K/V 头数，降低 KV cache 与带宽。
9. **FlashAttention 是近似吗？** 不是，IO-aware 的精确注意力，靠分块与重计算提速省显存。
10. **RoPE 为什么能外推？** 旋转编码让点积依赖相对位置，配合插值/缩放可扩展长度。
11. **BERT 和 GPT 的区别？** 双向 MLM vs 单向因果 LM；理解 vs 生成。
12. **LoRA 为什么有效？** 微调增量是低秩的，少量参数即可适配下游任务。
13. **Chinchilla 结论？** 计算最优约 20 tokens/参数；实际会按推理成本调整。
14. **MoE 的优缺点？** 总参数大、激活少；路由负载均衡与通信是难点。
15. **长上下文为什么难？** 注意力平方复杂度、KV cache 线性增长、远距离信息稀释。

## 十四、来源

- Vaswani et al., Attention Is All You Need（2017）：[arXiv](https://arxiv.org/abs/1706.03762)
- Jay Alammar, The Illustrated Transformer：[链接](https://jalammar.github.io/illustrated-transformer/)
- Lilian Weng, Attention? Attention!：[链接](https://lilianweng.github.io/posts/2018-06-24-attention/)
- Devlin et al., BERT（2018）：[arXiv](https://arxiv.org/abs/1810.04805)
- Brown et al., GPT-3 / Language Models are Few-Shot Learners（2020）：[arXiv](https://arxiv.org/abs/2005.14165)
- Raffel et al., T5（2019）：[arXiv](https://arxiv.org/abs/1910.10683)
- Hoffmann et al., Chinchilla / Training Compute-Optimal LLMs（2022）：[arXiv](https://arxiv.org/abs/2203.15556)
- Dao et al., FlashAttention（2022）：[arXiv](https://arxiv.org/abs/2205.14135)
- Su et al., RoFormer / RoPE（2021）：[arXiv](https://arxiv.org/abs/2104.09864)
- Hu et al., LoRA（2021）：[arXiv](https://arxiv.org/abs/2106.09685)
- Shazeer, Fast Transformer Decoding (MQA)（2019）：[arXiv](https://arxiv.org/abs/1911.02150)
- Ainslie et al., GQA（2023）：[arXiv](https://arxiv.org/abs/2305.13245)
- Fedus et al., Switch Transformers（2021）：[arXiv](https://arxiv.org/abs/2101.03961)
- Ouyang et al., InstructGPT（2022）：[arXiv](https://arxiv.org/abs/2203.02155)
- Rafailov et al., DPO（2023）：[arXiv](https://arxiv.org/abs/2305.18290)
- Kwon et al., PagedAttention / vLLM（2023）：[arXiv](https://arxiv.org/abs/2309.06180)
- Hugging Face, LLM Course：[链接](https://huggingface.co/learn/llm-course)
- Harvard NLP, The Annotated Transformer：[链接](https://nlp.seas.harvard.edu/annotated-transformer/)
