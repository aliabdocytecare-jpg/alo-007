import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/api_client.dart';
import '../widgets/case_stepper.dart';
import 'book_screen.dart';

class CaseDetailScreen extends StatefulWidget {
  final String lang;
  final String caseId;
  const CaseDetailScreen({super.key, required this.lang, required this.caseId});

  @override
  State<CaseDetailScreen> createState() => _CaseDetailScreenState();
}

class _CaseDetailScreenState extends State<CaseDetailScreen> {
  Map<String, dynamic>? _c;
  bool _loading = true;
  String _err = '';
  bool _busy = false;
  bool _showEnglishRef = false;

  bool get isAr => widget.lang == 'ar';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() { _loading = true; _err = ''; });
    try {
      final res = await ApiClient.get('/cases/${widget.caseId}?lang=${widget.lang}');
      setState(() => _c = Map<String, dynamic>.from(res));
    } catch (e) {
      setState(() => _err = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _fmtDate(dynamic iso) {
    if (iso == null) return '—';
    final d = DateTime.tryParse(iso.toString())?.toLocal();
    if (d == null) return iso.toString();
    final mm = d.month.toString().padLeft(2, '0');
    final dd = d.day.toString().padLeft(2, '0');
    final hh = d.hour.toString().padLeft(2, '0');
    final mi = d.minute.toString().padLeft(2, '0');
    return '${d.year}-$mm-$dd $hh:$mi';
  }

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  Future<void> _downloadPdf() async {
    final c = _c;
    if (c == null) return;
    setState(() => _busy = true);
    try {
      await ApiClient.downloadAndOpen('/cases/${c['id']}/report/pdf', 'Medical_Report_${c['case_number']}.pdf');
    } catch (e) {
      _toast(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _downloadDoc(Map<String, dynamic> doc) async {
    setState(() => _busy = true);
    try {
      final name = (doc['file_name'] ?? 'document.pdf').toString();
      await ApiClient.downloadAndOpen('/cases/${widget.caseId}/documents/${doc['id']}?download=1', name);
    } catch (e) {
      _toast(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _uploadDoc() async {
    final files = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png', 'docx']);
    final f = files.firstOrNull;
    if (f?.path == null) return;
    setState(() => _busy = true);
    try {
      await ApiClient.uploadFile('/cases/${widget.caseId}/documents', f!.path!, f.name);
      _toast(isAr ? 'تم رفع المستند بنجاح' : 'Document uploaded');
      await _load();
    } catch (e) {
      _toast(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancelCase() async {
    final reasons = [
      'Schedule Conflict',
      'Found Alternate Care / Provider',
      'Condition Improved',
      'Worsening Symptoms / Medical Emergency',
      'Other',
    ];
    String selectedReason = reasons.first;
    final detailCtrl = TextEditingController();

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialog) {
          final isEmergency = selectedReason == 'Worsening Symptoms / Medical Emergency';
          return AlertDialog(
            title: Text(isAr ? 'إلغاء الحالة' : 'Cancel Appointment / Case'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DropdownButtonFormField<String>(
                    initialValue: selectedReason,
                    isExpanded: true,
                    items: reasons.map((r) => DropdownMenuItem(value: r, child: Text(r, overflow: TextOverflow.ellipsis))).toList(),
                    onChanged: (v) => setDialog(() => selectedReason = v ?? reasons.first),
                  ),
                  if (isEmergency) ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(color: Colors.red.shade50, border: Border.all(color: Colors.red), borderRadius: BorderRadius.circular(8)),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(isAr ? 'تنبيه طوارئ: اتصل بـ 997 فوراً' : 'URGENT: Call 997 Immediately', style: TextStyle(color: Colors.red.shade900, fontWeight: FontWeight.bold)),
                          const SizedBox(height: 6),
                          FilledButton.icon(
                            style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700),
                            onPressed: () => launchUrl(Uri.parse('tel:997')),
                            icon: const Icon(Icons.call),
                            label: const Text('Call 997'),
                          ),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  TextField(
                    controller: detailCtrl,
                    decoration: InputDecoration(hintText: isAr ? 'ملاحظة إضافية (اختياري)...' : 'Additional details (optional)...'),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(isAr ? 'تراجع' : 'Keep Case')),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700),
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(isAr ? 'تأكيد الإلغاء' : 'Confirm Cancel'),
              ),
            ],
          );
        },
      ),
    );
    if (confirmed != true) return;
    final detail = detailCtrl.text.trim();
    final finalReason = selectedReason == 'Other' ? (detail.isNotEmpty ? detail : 'Other') : (detail.isNotEmpty ? '$selectedReason: $detail' : selectedReason);
    setState(() => _busy = true);
    try {
      await ApiClient.post('/cases/${widget.caseId}/cancel', {
        'reason': finalReason,
        'worsening': selectedReason == 'Worsening Symptoms / Medical Emergency',
      });
      await _load();
    } catch (e) {
      _toast(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _kv(String label, dynamic val) {
    final text = (val ?? '').toString().trim();
    if (text.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: RichText(
        text: TextSpan(
          style: const TextStyle(color: Color(0xFF1E293B), fontSize: 13.5, height: 1.4),
          children: [
            TextSpan(text: '$label: ', style: const TextStyle(fontWeight: FontWeight.bold)),
            TextSpan(text: text),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    final status = (c?['status'] ?? '').toString();
    final history = (c?['history'] is Map) ? Map<String, dynamic>.from(c!['history']) : <String, dynamic>{};
    final docs = (c?['documents'] as List?) ?? [];
    final rxList = (c?['prescriptions'] as List?) ?? [];
    final timeline = (c?['timeline'] as List?) ?? [];
    final hasReport = c != null && (c['report_released'] == true || c['final_report_published'] == true) && (c['final_report_ar'] != null || c['report'] != null || c['final_report_en'] != null);
    final canCancel = c != null && !['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].contains(status);

    return Scaffold(
      backgroundColor: const Color(0xFFF5F7F6),
      appBar: AppBar(
        title: Text(c?['case_number']?.toString() ?? (isAr ? 'تفاصيل الحالة' : 'Case Details')),
        actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh))],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _err.isNotEmpty
              ? Center(child: Text(_err, style: const TextStyle(color: Colors.red)))
              : c == null
                  ? const SizedBox.shrink()
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView(
                        padding: const EdgeInsets.all(16),
                        children: [
                          // 1. Live 5-Stage Tracking Stepper
                          CaseStepper(
                            workflow: c['workflow'] is Map ? Map<String, dynamic>.from(c['workflow']) : null,
                            status: status,
                            lang: widget.lang,
                          ),
                          const SizedBox(height: 12),

                          // 2. Document Request Alert (if ADDITIONAL_INFO_REQUIRED)
                          if (c['document_request_note'] != null && c['document_request_note'].toString().trim().isNotEmpty)
                            Container(
                              padding: const EdgeInsets.all(12),
                              margin: const EdgeInsets.only(bottom: 12),
                              decoration: BoxDecoration(color: const Color(0xFFFFFBEB), border: Border.all(color: const Color(0xFFFDE68A)), borderRadius: BorderRadius.circular(12)),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(isAr ? 'مستندات إضافية مطلوبة' : 'Additional Documents Requested', style: const TextStyle(fontWeight: FontWeight.bold, color: Color(0xFFB45309))),
                                  const SizedBox(height: 4),
                                  Text(c['document_request_note'].toString()),
                                ],
                              ),
                            ),

                          // 3. Case & Clinical Details
                          Card(
                            color: Colors.white,
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(isAr ? 'تفاصيل الحالة' : 'Case & Clinical Details', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF0D3B3E))),
                                  const Divider(),
                                  _kv(isAr ? 'النوع' : 'Service', '${c['service_type'] ?? ''}${c['service_subtype'] != null ? ' / ${c['service_subtype']}' : ''}'),
                                  _kv(isAr ? 'التخصص' : 'Specialty', c['specialty']),
                                  _kv(isAr ? 'الغرض' : 'Purpose', c['purpose']),
                                  _kv(isAr ? 'السبب / الشكوى' : 'Reason', c['reason']),
                                  _kv(isAr ? 'الأعراض' : 'Symptoms', history['symptoms']),
                                  _kv(isAr ? 'الأدوية الحالية' : 'Medications', history['medications']),
                                  _kv(isAr ? 'الحساسية' : 'Allergies', history['allergies']),
                                  _kv(isAr ? 'التشخيص الحالي' : 'Diagnosis', history['diagnosis']),
                                  _kv(isAr ? 'تاريخ الإنشاء' : 'Created', _fmtDate(c['created_at'])),
                                ],
                              ),
                            ),
                          ),
                          const SizedBox(height: 12),

                          // 4. Appointment & Google Meet
                          if (c['consultation'] != null) ...[
                            Card(
                              color: Colors.white,
                              child: Padding(
                                padding: const EdgeInsets.all(14),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: [
                                    Text(isAr ? 'تفاصيل الموعد' : 'Consultation Appointment', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF0D3B3E))),
                                    const SizedBox(height: 6),
                                    _kv(isAr ? 'الموعد' : 'Scheduled', _fmtDate(c['consultation']['scheduled_at'])),
                                    _kv(isAr ? 'الطبيب' : 'Doctor', c['consultation']['doctor_name']),
                                    if (c['consultation']['meet_url'] != null)
                                      FilledButton.icon(
                                        onPressed: () => launchUrl(Uri.parse(c['consultation']['meet_url']), mode: LaunchMode.externalApplication),
                                        icon: const Icon(Icons.video_call),
                                        label: Text(isAr ? 'انضمام لاجتماع Google Meet' : 'Join Video Consultation Room'),
                                      )
                                    else
                                      Text(isAr ? 'سيظهر رابط الاجتماع قبل ساعتين من الموعد.' : 'Meeting link appears before your scheduled slot.', style: const TextStyle(color: Colors.grey, fontSize: 12.5)),
                                  ],
                                ),
                              ),
                            ),
                            const SizedBox(height: 12),
                          ],

                          // 5. Final Medical Report + PDF Download
                          if (c['service_type'] != 'SERVICE' && status != 'CANCELLED') ...[
                            Card(
                              color: hasReport ? const Color(0xFFF0FDF4) : Colors.white,
                              child: Padding(
                                padding: const EdgeInsets.all(14),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: [
                                    Text(isAr ? 'التقرير الطبي النهائي' : 'Final Medical Report', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF166534))),
                                    const SizedBox(height: 8),
                                    if (hasReport) ...[
                                      if (c['final_report_ar'] != null)
                                        Directionality(
                                          textDirection: TextDirection.rtl,
                                          child: Text(c['final_report_ar'].toString(), style: const TextStyle(fontSize: 15, height: 1.6)),
                                        )
                                      else
                                        Text((c['report'] ?? c['final_report_en']).toString()),
                                      if (c['final_report_ar'] != null && (c['final_report_en'] != null || c['report'] != null)) ...[
                                        const SizedBox(height: 8),
                                        TextButton(
                                          onPressed: () => setState(() => _showEnglishRef = !_showEnglishRef),
                                          child: Text(_showEnglishRef ? 'Hide English Reference' : 'View English Reference'),
                                        ),
                                        if (_showEnglishRef)
                                          Container(
                                            padding: const EdgeInsets.all(10),
                                            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(8)),
                                            child: Text((c['final_report_en'] ?? c['report']).toString()),
                                          ),
                                      ],
                                      const SizedBox(height: 12),
                                      FilledButton.icon(
                                        onPressed: _busy ? null : _downloadPdf,
                                        icon: const Icon(Icons.download),
                                        label: Text(isAr ? 'تحميل التقرير PDF' : 'Download PDF Report'),
                                      ),
                                    ] else
                                      Text(isAr ? 'التقرير الطبي قيد الإعداد وسيظهر هنا عند جاهزيته.' : 'Your medical report is being prepared and will appear here once released.', style: const TextStyle(color: Colors.grey)),
                                  ],
                                ),
                              ),
                            ),
                            const SizedBox(height: 12),
                          ],

                          // 6. Prescriptions
                          if (c['report_released'] == true && rxList.isNotEmpty) ...[
                            Card(
                              color: Colors.white,
                              child: Padding(
                                padding: const EdgeInsets.all(14),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(isAr ? 'الوصفات الطبية' : 'Prescriptions', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF0D3B3E))),
                                    const Divider(),
                                    ...rxList.map((rx) => Padding(
                                          padding: const EdgeInsets.only(bottom: 8),
                                          child: Text('• ${rx['drug_name']} (${rx['dosage'] ?? '—'}) · ${rx['frequency'] ?? '—'} · ${rx['duration'] ?? '—'}'),
                                        )),
                                  ],
                                ),
                              ),
                            ),
                            const SizedBox(height: 12),
                          ],

                          // 7. Documents (List + Download + Upload)
                          Card(
                            color: Colors.white,
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Text('${isAr ? 'المستندات الطبية' : 'Medical Documents'} (${docs.length})', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF0D3B3E))),
                                  const SizedBox(height: 8),
                                  if (docs.isEmpty)
                                    Text(isAr ? 'لا توجد مستندات مرفوعة.' : 'No documents uploaded yet.', style: const TextStyle(color: Colors.grey))
                                  else
                                    ...docs.map((d) {
                                      final docMap = Map<String, dynamic>.from(d);
                                      return ListTile(
                                        contentPadding: EdgeInsets.zero,
                                        leading: const Icon(Icons.insert_drive_file_outlined, color: Color(0xFF0D3B3E)),
                                        title: Text(docMap['file_name']?.toString() ?? 'Document', maxLines: 1, overflow: TextOverflow.ellipsis),
                                        subtitle: Text('${docMap['category'] ?? ''} · ${_fmtDate(docMap['created_at'])}', style: const TextStyle(fontSize: 11.5)),
                                        trailing: IconButton(
                                          icon: const Icon(Icons.download_outlined),
                                          onPressed: _busy ? null : () => _downloadDoc(docMap),
                                        ),
                                      );
                                    }),
                                  if (status != 'CANCELLED') ...[
                                    const SizedBox(height: 8),
                                    OutlinedButton.icon(
                                      onPressed: _busy ? null : _uploadDoc,
                                      icon: const Icon(Icons.upload_file),
                                      label: Text(isAr ? 'رفع مستند إضافي' : 'Upload Additional Report'),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          ),
                          const SizedBox(height: 12),

                          // 8. Live Case History / Timeline
                          Card(
                            color: Colors.white,
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(isAr ? 'سجل متابعة الحالة' : 'Case Tracking History', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF0D3B3E))),
                                  const Divider(),
                                  if (timeline.isEmpty)
                                    Text(isAr ? 'لا توجد تحديثات بعد.' : 'No updates yet.', style: const TextStyle(color: Colors.grey))
                                  else
                                    ...timeline.map((ev) {
                                      final msg = isAr ? (ev['message_ar'] ?? ev['message_en'] ?? ev['to_status'] ?? '') : (ev['message_en'] ?? ev['to_status'] ?? '');
                                      return Padding(
                                        padding: const EdgeInsets.only(bottom: 10),
                                        child: Row(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            const Icon(Icons.circle, size: 8, color: Color(0xFF0F766E)),
                                            const SizedBox(width: 8),
                                            Expanded(
                                              child: Column(
                                                crossAxisAlignment: CrossAxisAlignment.start,
                                                children: [
                                                  Text(msg.toString(), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                                                  Text(_fmtDate(ev['created_at']), style: const TextStyle(fontSize: 11.5, color: Colors.grey)),
                                                ],
                                              ),
                                            ),
                                          ],
                                        ),
                                      );
                                    }),
                                ],
                              ),
                            ),
                          ),
                          const SizedBox(height: 14),

                          // 9. Follow-Up & Cancel Actions
                          if (c['can_follow_up'] == true)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 10),
                              child: FilledButton.icon(
                                onPressed: () => Navigator.push(
                                  context,
                                  MaterialPageRoute(builder: (_) => BookScreen(lang: widget.lang, serviceType: 'CONSULTATION', parentCaseId: c['id'].toString())),
                                ),
                                icon: const Icon(Icons.event_repeat),
                                label: Text(isAr ? 'حجز متابعة' : 'Request Follow-Up'),
                              ),
                            ),
                          if (canCancel)
                            OutlinedButton.icon(
                              onPressed: _busy ? null : _cancelCase,
                              style: OutlinedButton.styleFrom(foregroundColor: Colors.red.shade700, side: BorderSide(color: Colors.red.shade200)),
                              icon: const Icon(Icons.cancel_outlined),
                              label: Text(isAr ? 'إلغاء الحالة' : 'Cancel Case'),
                            ),
                          const SizedBox(height: 24),
                        ],
                      ),
                    ),
    );
  }
}
