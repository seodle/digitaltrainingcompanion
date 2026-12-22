import React, { useState, useEffect } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Check as CheckIcon,
  Close as CloseIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
} from '@mui/icons-material';
import axios from 'axios';
import { BACKEND_URL } from '../../config';
import { useMessageService } from '../../services/MessageService';

/**
 * The participants (student emails) of a research monitoring. Only the monitoring owner opens it.
 * The server never sends anything but { id, email, tracked }.
 */
const ParticipantsDialog = ({ open, onClose, monitoringId, onCountChange = () => {} }) => {
  const { getMessage } = useMessageService();
  const [participants, setParticipants] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [pasteText, setPasteText] = useState('');
  const [addResult, setAddResult] = useState(null); // { addedCount, invalid, duplicates }
  const [editing, setEditing] = useState(null); // { id, email }
  const [confirmation, setConfirmation] = useState(null); // { type: 'untrack' | 'delete', participant }

  const participantsUrl = `${BACKEND_URL}/monitorings/${monitoringId}/participants`;
  const authConfig = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

  const showError = (err) => setError(err.response?.data?.error || getMessage('participants_error_generic'));

  const replaceList = (list) => {
    setParticipants(list);
    onCountChange(list.length);
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setAddResult(null);
    setPasteText('');
    setEditing(null);
    setIsLoading(true);
    axios.get(participantsUrl, authConfig())
      .then((response) => replaceList(response.data.participants))
      .catch(showError)
      .finally(() => setIsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, monitoringId]);

  const handleAdd = async () => {
    if (!pasteText.trim()) return;
    setError(null);
    try {
      const { data } = await axios.post(participantsUrl, { emails: pasteText }, authConfig());
      replaceList(data.participants);
      setAddResult({ addedCount: data.addedCount, invalid: data.invalid, duplicates: data.duplicates });
      // what could not be added stays in the box, so it can be corrected
      setPasteText(data.invalid.join('\n'));
    } catch (err) {
      showError(err);
    }
  };

  const handleSaveEmail = async () => {
    setError(null);
    try {
      const { data } = await axios.put(`${participantsUrl}/${editing.id}`, { email: editing.email }, authConfig());
      setParticipants((current) => current.map((p) => (p.id === data.participant.id ? data.participant : p)));
      setEditing(null);
    } catch (err) {
      showError(err);
    }
  };

  const handleConfirm = async () => {
    const { type, participant } = confirmation;
    setConfirmation(null);
    setError(null);
    try {
      if (type === 'untrack') {
        const { data } = await axios.put(`${participantsUrl}/${participant.id}/untrack`, {}, authConfig());
        setParticipants((current) => current.map((p) => (p.id === data.participant.id ? data.participant : p)));
      } else {
        await axios.delete(`${participantsUrl}/${participant.id}`, authConfig());
        replaceList(participants.filter((p) => p.id !== participant.id));
      }
    } catch (err) {
      showError(err);
    }
  };

  const renderParticipant = (participant) => (
    <Box
      key={participant.id}
      sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}
    >
      {editing?.id === participant.id ? (
        <>
          <TextField
            size="small"
            fullWidth
            autoFocus
            value={editing.email}
            onChange={(e) => setEditing({ ...editing, email: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveEmail();
              if (e.key === 'Escape') setEditing(null);
            }}
          />
          <IconButton size="small" onClick={handleSaveEmail}><CheckIcon fontSize="small" /></IconButton>
          <IconButton size="small" onClick={() => setEditing(null)}><CloseIcon fontSize="small" /></IconButton>
        </>
      ) : (
        <>
          <Typography variant="body2" sx={{ flex: 1, wordBreak: 'break-all' }}>{participant.email}</Typography>
          <Tooltip title={getMessage(participant.tracked ? 'participants_tracked_tooltip' : 'participants_not_tracked_tooltip')}>
            <span>
              {/* a participant can only stop being tracked, never become tracked again from here */}
              <Checkbox
                size="small"
                checked={participant.tracked}
                disabled={!participant.tracked}
                onChange={() => setConfirmation({ type: 'untrack', participant })}
              />
            </span>
          </Tooltip>
          <Tooltip title={getMessage('label_edit')}>
            <IconButton size="small" onClick={() => setEditing({ id: participant.id, email: participant.email })}>
              <EditIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={getMessage('label_delete')}>
            <IconButton size="small" onClick={() => setConfirmation({ type: 'delete', participant })}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </>
      )}
    </Box>
  );

  return (
    <>
      <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" onClick={(e) => e.stopPropagation()}>
        <DialogTitle>{`${getMessage('label_participants')} (${participants.length})`}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{getMessage('participants_description')}</DialogContentText>

          <TextField
            fullWidth
            multiline
            minRows={3}
            maxRows={8}
            placeholder={getMessage('participants_paste_placeholder')}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 1, mb: 1 }}>
            <Button variant="contained" onClick={handleAdd} disabled={!pasteText.trim()}>
              {getMessage('label_add')}
            </Button>
          </Box>

          {addResult && (
            <Alert severity={addResult.invalid.length > 0 ? 'warning' : 'success'} sx={{ mb: 1 }}>
              {`${getMessage('participants_added')}: ${addResult.addedCount}`}
              {addResult.duplicates.length > 0 && ` · ${getMessage('participants_duplicates')}: ${addResult.duplicates.length}`}
              {addResult.invalid.length > 0 && ` · ${getMessage('participants_invalid')}: ${addResult.invalid.length}`}
            </Alert>
          )}
          {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}

          {isLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress size={24} /></Box>
          ) : participants.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
              {getMessage('participants_empty')}
            </Typography>
          ) : (
            <Box sx={{ maxHeight: '40vh', overflowY: 'auto' }}>{participants.map(renderParticipant)}</Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{getMessage('label_close')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(confirmation)} onClose={() => setConfirmation(null)} onClick={(e) => e.stopPropagation()}>
        <DialogTitle>
          {getMessage(confirmation?.type === 'untrack' ? 'participants_untrack_title' : 'participants_delete_title')}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirmation?.participant.email}
          </DialogContentText>
          <DialogContentText sx={{ mt: 1 }}>
            {getMessage(confirmation?.type === 'untrack' ? 'participants_untrack_message' : 'participants_delete_message')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmation(null)}>{getMessage('label_cancel')}</Button>
          <Button color="error" onClick={handleConfirm} autoFocus>
            {getMessage(confirmation?.type === 'untrack' ? 'participants_untrack_confirm' : 'label_delete')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default ParticipantsDialog;
