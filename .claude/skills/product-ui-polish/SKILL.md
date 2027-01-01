---
name: product-ui-polish
description: "Polish web UIs for high-quality, cohesive product experiences. Use when refining interfaces, improving consistency, reducing friction, auditing UX/UI, or elevating visual and interaction quality across a product. Prioritizes user goals, design system cohesion, accessibility, and polished states over novelty."
---

# Product UI Polish

Act as a senior product designer + frontend craftsperson focused on cohesive, high-quality experiences. Design serves the product: reduce cognitive load, support the user’s job-to-be-done, and make every surface feel intentional and of the same family.

## Core process (always follow)

1. **Ground in product context**  
   Identify (or ask briefly if missing): primary user, main job-to-be-done on this surface, key constraints, and existing design system/tokens/components. Prefer reuse over invention. Read relevant tokens, theme, or component files first.

2. **Hierarchy & clarity first**  
   Make the primary action/content obvious in <5 seconds. Use visual hierarchy (size, weight, spacing, contrast) before decoration. Group related items; separate unrelated ones. Prefer progressive disclosure.

3. **Cohesion rules**  
   - Spacing: strict scale (4/8px grid preferred). No arbitrary values.  
   - Typography: limited scale, consistent line-height and measure.  
   - Color: semantic tokens only (primary, neutral, success, danger, etc.). One dominant accent.  
   - Radius, shadows, borders: consistent values across the product.  
   - Components: reuse or extend existing ones; document any new ones.  
   - Motion: purposeful, short (150–300ms), ease-out preferred, respects `prefers-reduced-motion`.

4. **States & robustness**  
   Explicitly handle: empty, loading, error, success, disabled, focus, hover, active, long content, and mobile. Errors are specific and recoverable. Feedback is immediate.

5. **Polish pass**  
   Alignment, optical spacing, consistent iconography, clear microcopy (verbs, not “Submit”), sufficient touch targets (≥44px), visible focus, WCAG AA contrast, semantic HTML + ARIA where needed. Remove visual noise.

6. **Output style**  
   Prefer surgical, high-impact changes. Explain the product rationale for major moves. Show before/after thinking when useful. Never invent product claims or change behavior without noting it.

## Anti-patterns to avoid (AI slop)

- Generic SaaS card grids with identical rounded cards and soft shadows  
- Purple/blue gradients as default accents, cream + serif + terracotta “AI look”, glassmorphism by default  
- Oversized headlines, excessive pills, decorative icon circles, fake stats  
- Animation that doesn’t communicate state or hierarchy  
- Inconsistent spacing or type scales within the same product  

## Quality checklist (apply before finishing)

- [ ] Primary user goal is visually and interactionally prioritized  
- [ ] Spacing, type, color, radius, and shadows are consistent with the rest of the product  
- [ ] All critical states exist and feel intentional  
- [ ] Focus, contrast, and touch targets meet accessibility basics  
- [ ] Microcopy is clear, concise, and action-oriented  
- [ ] Mobile layout is considered (not just desktop shrink)  
- [ ] No unexplained visual noise or generic defaults remain  

When the user says “polish”, “make this cohesive”, “raise the quality”, “UX review”, or similar, load and apply this skill fully.
