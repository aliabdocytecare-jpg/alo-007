import 'package:flutter/material.dart';

class CaseStepper extends StatelessWidget {
  final Map<String, dynamic>? workflow;
  final String status;
  final String lang;
  final bool compact;

  const CaseStepper({
    super.key,
    required this.workflow,
    required this.status,
    required this.lang,
    this.compact = false,
  });

  @override
  Widget build(BuildContext context) {
    final isAr = lang == 'ar';
    if (status == 'CANCELLED') {
      return Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: const Color(0xFFFEF2F2),
          border: Border.all(color: const Color(0xFFFCA5A5)),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Text(
          isAr ? 'تم إلغاء هذه الحالة' : 'Case Cancelled',
          style: const TextStyle(color: Color(0xFF991B1B), fontWeight: FontWeight.bold),
        ),
      );
    }

    final stages = (workflow?['stages'] as List?) ?? [];
    if (stages.isEmpty) return const SizedBox.shrink();

    final currentIdx = (workflow?['current_stage'] is int) ? (workflow!['current_stage'] as int) : 1;
    final activeStage = stages.cast<Map>().firstWhere(
          (s) => s['status'] == 'active',
          orElse: () => stages.last as Map,
        );
    final title = isAr
        ? (activeStage['label_ar'] ?? activeStage['label'] ?? '').toString()
        : (activeStage['label'] ?? '').toString();
    final nextAction = isAr
        ? (activeStage['next_action_ar'] ?? activeStage['next_action'] ?? '').toString()
        : (activeStage['next_action'] ?? '').toString();
    final holding = (activeStage['holding_role'] ?? '').toString();

    return Container(
      padding: EdgeInsets.all(compact ? 12 : 14),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: const Color(0xFFE2E8F0)),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      isAr ? 'المرحلة $currentIdx من ${stages.length}' : 'STAGE $currentIdx OF ${stages.length}',
                      style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Color(0xFF0F766E)),
                    ),
                    const SizedBox(height: 2),
                    Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                  ],
                ),
              ),
              if (holding.isNotEmpty)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(color: const Color(0xFFE0F2FE), borderRadius: BorderRadius.circular(99)),
                  child: Text(holding, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF0369A1))),
                ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: List.generate(stages.length, (i) {
              final st = stages[i] as Map;
              final stStatus = st['status']?.toString() ?? 'pending';
              final isDone = stStatus == 'completed';
              final isActive = stStatus == 'active';
              final dotColor = isDone
                  ? const Color(0xFF16A34A)
                  : isActive
                      ? const Color(0xFF0D3B3E)
                      : const Color(0xFFCBD5E1);
              final label = isAr ? (st['label_ar'] ?? st['label'] ?? '').toString() : (st['label'] ?? '').toString();

              return Expanded(
                child: Column(
                  children: [
                    Row(
                      children: [
                        if (i > 0)
                          Expanded(child: Container(height: 2, color: isDone || isActive ? const Color(0xFF16A34A) : const Color(0xFFE2E8F0)))
                        else
                          const Spacer(),
                        Container(
                          width: 24,
                          height: 24,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(color: dotColor, shape: BoxShape.circle),
                          child: isDone
                              ? const Icon(Icons.check, size: 14, color: Colors.white)
                              : Text('${i + 1}', style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: isActive ? Colors.white : const Color(0xFF475569))),
                        ),
                        if (i < stages.length - 1)
                          Expanded(child: Container(height: 2, color: isDone ? const Color(0xFF16A34A) : const Color(0xFFE2E8F0)))
                        else
                          const Spacer(),
                      ],
                    ),
                    if (!compact) ...[
                      const SizedBox(height: 4),
                      Text(
                        label,
                        textAlign: TextAlign.center,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 10, fontWeight: isActive ? FontWeight.bold : FontWeight.normal, color: isActive ? const Color(0xFF0D3B3E) : const Color(0xFF64748B)),
                      ),
                    ],
                  ],
                ),
              );
            }),
          ),
          if (nextAction.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(color: const Color(0xFFF8FAFC), borderRadius: BorderRadius.circular(8), border: Border.all(color: const Color(0xFFE2E8F0))),
              child: Text(
                '${isAr ? 'الإجراء التالي:' : 'Next:'} $nextAction',
                style: const TextStyle(fontSize: 12, color: Color(0xFF334155)),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
