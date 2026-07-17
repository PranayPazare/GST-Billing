import { useState, useEffect } from 'react';
import { RefreshCw, Plus, Edit3, Trash2, Play, Pause, X, Save } from 'lucide-react';
import { getAllRecurring, saveRecurring, deleteRecurring, getAllClients, saveBill, getNextInvoiceNumber } from '../store';
import { formatCurrency, INVOICE_TYPES } from '../utils';
import { toast } from './Toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { confirm } from '@/components/ui/confirm';

const FREQUENCIES = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
];

const emptyForm = {
  clientName: '', clientState: '', clientGstin: '', clientAddress: '',
  frequency: 'monthly', invoiceType: 'tax-invoice',
  items: [{ name: '', hsn: '', quantity: 1, rate: '', taxPercent: 18, discount: 0 }],
  notes: '', nextDate: '', active: true,
};

export default function RecurringInvoices() {
  const [templates, setTemplates] = useState([]);
  const [clients, setClients] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ ...emptyForm });

  const load = async () => {
    try {
      const [recs, cls] = await Promise.all([getAllRecurring(), getAllClients()]);
      setTemplates(recs);
      setClients(cls);
    } catch {
      toast('Failed to load data', 'error');
    }
  };

  useEffect(() => { load(); }, []);

  const openAdd = () => {
    const nextMonth = new Date();
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    nextMonth.setDate(1);
    setForm({ ...emptyForm, nextDate: nextMonth.toISOString().split('T')[0] });
    setEditingId(null);
    setShowForm(true);
  };

  const openEdit = (tpl) => {
    setForm({
      clientName: tpl.clientName || '',
      clientState: tpl.clientState || '',
      clientGstin: tpl.clientGstin || '',
      clientAddress: tpl.clientAddress || '',
      frequency: tpl.frequency || 'monthly',
      invoiceType: tpl.invoiceType || 'tax-invoice',
      // Migrate v1.6.7-and-earlier templates that used `description` — the
       // server-side auto-fire reads `name`, so a template with description
       // fired blank rows. Normalize on load.
      items: (tpl.items && tpl.items.length > 0)
        ? tpl.items.map(i => ({ ...i, name: i.name || i.description || '' }))
        : [{ name: '', hsn: '', quantity: 1, rate: '', taxPercent: 18, discount: 0 }],
      notes: tpl.notes || '',
      nextDate: tpl.nextDate || '',
      active: tpl.active !== false,
    });
    setEditingId(tpl.id);
    setShowForm(true);
  };

  const closeForm = () => { setShowForm(false); setEditingId(null); };

  const updateField = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

  const updateItem = (idx, field, value) => {
    setForm(prev => {
      const items = [...prev.items];
      items[idx] = { ...items[idx], [field]: value };
      return { ...prev, items };
    });
  };

  const addItem = () => {
    setForm(prev => ({
      ...prev,
      items: [...prev.items, { name: '', hsn: '', quantity: 1, rate: '', taxPercent: 18, discount: 0 }],
    }));
  };

  const removeItem = (idx) => {
    if (form.items.length <= 1) return;
    setForm(prev => ({ ...prev, items: prev.items.filter((_, i) => i !== idx) }));
  };

  const selectClient = (cli) => {
    setForm(prev => ({
      ...prev,
      clientName: cli.name || '',
      clientState: cli.state || '',
      clientGstin: cli.gstin || '',
      clientAddress: cli.address || '',
    }));
  };

  const handleSave = async () => {
    if (!form.clientName.trim()) { toast('Client name required', 'warning'); return; }
    if (!form.items.some(i => i.name && i.rate)) { toast('Add at least one item with description and rate', 'warning'); return; }
    try {
      await saveRecurring({
        ...(editingId ? { id: editingId } : {}),
        ...form,
        items: form.items.filter(i => i.name),
      });
      toast(editingId ? 'Template updated' : 'Recurring invoice created', 'success');
      closeForm();
      load();
    } catch {
      toast('Failed to save', 'error');
    }
  };

  const handleDelete = async (id) => {
    if (await confirm({ description: 'Delete this recurring invoice template?', confirmText: 'Delete', variant: 'destructive' })) {
      try { await deleteRecurring(id); toast('Deleted', 'success'); load(); }
      catch { toast('Failed to delete', 'error'); }
    }
  };

  const toggleActive = async (tpl) => {
    await saveRecurring({ ...tpl, active: !tpl.active });
    toast(tpl.active ? 'Paused' : 'Activated', 'info');
    load();
  };

  const generateNow = async (tpl) => {
    try {
      const typeConfig = INVOICE_TYPES[tpl.invoiceType || 'tax-invoice'];
      const invoiceNumber = await getNextInvoiceNumber(typeConfig.prefix);
      const today = new Date().toISOString().split('T')[0];

      const items = (tpl.items || []).map(i => ({
        name: i.name,
        hsn: i.hsn || '',
        quantity: parseFloat(i.quantity) || 1,
        rate: parseFloat(i.rate) || 0,
        taxPercent: parseFloat(i.taxPercent) || 0,
        discount: parseFloat(i.discount) || 0,
      }));

      const totalAmount = items.reduce((sum, i) => {
        const base = i.quantity * i.rate - i.discount;
        return sum + base + (base * i.taxPercent / 100);
      }, 0);
      const totalTaxAmount = items.reduce((sum, i) => {
        const base = i.quantity * i.rate - i.discount;
        return sum + (base * i.taxPercent / 100);
      }, 0);

      const bill = {
        id: invoiceNumber,
        invoiceNumber,
        invoiceDate: today,
        invoiceType: tpl.invoiceType || 'tax-invoice',
        clientName: tpl.clientName,
        totalAmount: Math.round(totalAmount * 100) / 100,
        totalTaxAmount: Math.round(totalTaxAmount * 100) / 100,
        status: 'unpaid',
        paidAmount: 0,
        payments: [],
        data: {
          details: { invoiceNumber, invoiceDate: today },
          client: { name: tpl.clientName, state: tpl.clientState, gstin: tpl.clientGstin, address: tpl.clientAddress },
          items,
        },
        generatedFrom: tpl.id,
      };

      await saveBill(bill);

      // Advance next date
      const next = new Date(tpl.nextDate || today);
      if (tpl.frequency === 'weekly') next.setDate(next.getDate() + 7);
      else if (tpl.frequency === 'monthly') next.setMonth(next.getMonth() + 1);
      else if (tpl.frequency === 'quarterly') next.setMonth(next.getMonth() + 3);
      else if (tpl.frequency === 'yearly') next.setFullYear(next.getFullYear() + 1);

      await saveRecurring({ ...tpl, nextDate: next.toISOString().split('T')[0], lastGenerated: today });

      toast(`Invoice ${invoiceNumber} generated for ${tpl.clientName}`, 'success');
      load();
    } catch (err) {
      toast('Failed to generate: ' + err.message, 'error');
    }
  };

  const getDueTemplates = () => {
    const today = new Date().toISOString().split('T')[0];
    return templates.filter(t => t.active !== false && t.nextDate && t.nextDate <= today);
  };

  const dueTemplates = getDueTemplates();

  return (
    <div className="dashboard-container">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Recurring Invoices</h1>
          <p className="text-sm text-muted-foreground">Auto-generate invoices for retainer clients</p>
        </div>
        <Button onClick={openAdd}><Plus className="size-4" /> New Template</Button>
      </div>

      {/* Due Now Alert */}
      {dueTemplates.length > 0 && (
        <Card className="mb-6 border-l-4 border-l-amber-500 bg-amber-50 dark:bg-amber-950/30">
          <CardContent className="py-4">
            <h4 className="mb-2 font-semibold text-amber-800 dark:text-amber-300">{dueTemplates.length} invoice{dueTemplates.length > 1 ? 's' : ''} due for generation</h4>
            <div className="flex flex-wrap gap-2">
              {dueTemplates.map(tpl => (
                <Button key={tpl.id} size="sm" onClick={() => generateNow(tpl)}>
                  <Play className="size-4" /> {tpl.clientName} — {FREQUENCIES.find(f => f.value === tpl.frequency)?.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Add/Edit Modal */}
      <Dialog open={showForm} onOpenChange={o => { if (!o) closeForm(); }}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit Template' : 'New Recurring Invoice'}</DialogTitle>
          </DialogHeader>

          {/* Client picker */}
          {!editingId && clients.length > 0 && !form.clientName && (
            <div className="mb-2">
              <Label className="mb-1.5 block">Quick Select Client</Label>
              <div className="client-picker">
                {clients.map(cli => (
                  <button key={cli.id} className="client-picker-item" onClick={() => selectClient(cli)}>
                    <strong>{cli.name}</strong>
                    <span>{cli.state}{cli.gstin ? ` | ${cli.gstin}` : ''}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="mb-1.5 block">Client Name *</Label>
              <Input type="text" value={form.clientName} onChange={e => updateField('clientName', e.target.value)} />
            </div>
            <div>
              <Label className="mb-1.5 block">Client GSTIN</Label>
              <Input type="text" value={form.clientGstin} onChange={e => updateField('clientGstin', e.target.value)} maxLength={15} />
            </div>
            <div>
              <Label className="mb-1.5 block">Frequency</Label>
              <Select value={form.frequency} onValueChange={v => updateField('frequency', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FREQUENCIES.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block">Next Due Date</Label>
              <DatePicker value={form.nextDate} onChange={v => updateField('nextDate', v)} />
            </div>
            <div>
              <Label className="mb-1.5 block">Invoice Type</Label>
              <Select value={form.invoiceType} onValueChange={v => updateField('invoiceType', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(INVOICE_TYPES).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Line Items */}
          <h4 className="mt-2 mb-1 text-sm font-semibold">Line Items</h4>
          {form.items.map((item, idx) => (
            <div key={idx} className="flex flex-wrap items-end gap-2">
              <div className="flex-[2] min-w-40">
                <Label className="mb-1.5 block">Description</Label>
                <Input type="text" value={item.name} onChange={e => updateItem(idx, 'name', e.target.value)} />
              </div>
              <div className="w-20">
                <Label className="mb-1.5 block">Qty</Label>
                <Input type="number" value={item.quantity} onChange={e => updateItem(idx, 'quantity', e.target.value)} min="1" />
              </div>
              <div className="w-24">
                <Label className="mb-1.5 block">Rate</Label>
                <Input type="number" value={item.rate} onChange={e => updateItem(idx, 'rate', e.target.value)} min="0" />
              </div>
              <div className="w-20">
                <Label className="mb-1.5 block">GST%</Label>
                <Input type="number" value={item.taxPercent} onChange={e => updateItem(idx, 'taxPercent', e.target.value)} min="0" />
              </div>
              <div>
                {form.items.length > 1 && (
                  <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => removeItem(idx)}><X className="size-4" /></Button>
                )}
              </div>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={addItem} className="mb-2 self-start">
            <Plus className="size-4" /> Add Item
          </Button>

          <DialogFooter>
            <Button variant="outline" onClick={closeForm}>Cancel</Button>
            <Button onClick={handleSave}><Save className="size-4" /> {editingId ? 'Update' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Templates List */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Recurring Templates</CardTitle>
        </CardHeader>
        <CardContent>
          {templates.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
              <RefreshCw className="size-12" />
              <p>No recurring invoices set up yet.</p>
              <Button onClick={openAdd}><Plus className="size-4" /> Create Template</Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[700px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Client</TableHead>
                    <TableHead>Frequency</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Next Due</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {templates.map(tpl => {
                    const total = (tpl.items || []).reduce((s, i) => {
                      const base = (parseFloat(i.quantity) || 1) * (parseFloat(i.rate) || 0) - (parseFloat(i.discount) || 0);
                      return s + base + (base * (parseFloat(i.taxPercent) || 0) / 100);
                    }, 0);
                    const isDue = tpl.active !== false && tpl.nextDate && tpl.nextDate <= new Date().toISOString().split('T')[0];
                    return (
                      <TableRow key={tpl.id} className={isDue ? 'bg-amber-50 dark:bg-amber-950/30' : ''}>
                        <TableCell className="font-medium">{tpl.clientName}</TableCell>
                        <TableCell><Badge variant="secondary">{FREQUENCIES.find(f => f.value === tpl.frequency)?.label}</Badge></TableCell>
                        <TableCell className="text-muted-foreground">{INVOICE_TYPES[tpl.invoiceType || 'tax-invoice']?.label}</TableCell>
                        <TableCell className="text-right font-bold">{formatCurrency(total)}</TableCell>
                        <TableCell className={isDue ? 'font-bold text-amber-600' : 'text-muted-foreground'}>
                          {tpl.nextDate ? new Date(tpl.nextDate).toLocaleDateString('en-IN') : '-'}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary" className={tpl.active !== false
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'}>
                            {tpl.active !== false ? 'Active' : 'Paused'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <Button variant="ghost" size="icon" className="size-7 text-green-600" onClick={() => generateNow(tpl)} title="Generate Now"><Play className="size-4" /></Button>
                            <Button variant="ghost" size="icon" className="size-7 text-blue-600" onClick={() => toggleActive(tpl)} title={tpl.active !== false ? 'Pause' : 'Activate'}>
                              {tpl.active !== false ? <Pause className="size-4" /> : <Play className="size-4" />}
                            </Button>
                            <Button variant="ghost" size="icon" className="size-7 text-blue-600" onClick={() => openEdit(tpl)} title="Edit"><Edit3 className="size-4" /></Button>
                            <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => handleDelete(tpl.id)} title="Delete"><Trash2 className="size-4" /></Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
