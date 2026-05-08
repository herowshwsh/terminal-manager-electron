import React, { useState, useEffect } from "react";
import {
  Modal,
  Form,
  Input,
  Select,
  Button,
  List,
  message,
  Tag,
  Popconfirm,
  Tooltip,
} from "antd";
import {
  CloudOutlined,
  HistoryOutlined,
  DeleteOutlined,
} from "@ant-design/icons";
import { listConnections, removeConnection, type ConnectionHistory } from "../storage/localData";

export interface SSHConfig {
  host: string;
  port: number;
  username: string;
  password?: string;
  authType: "password" | "key";
  privateKeyPath?: string;
  name?: string;
}

interface SSHConnectionDialogProps {
  open: boolean;
  onClose: () => void;
  onConnect: (config: SSHConfig) => void;
}

const SSHConnectionDialog: React.FC<SSHConnectionDialogProps> = ({
  open,
  onClose,
  onConnect,
}) => {
  const [form] = Form.useForm();
  const [authType, setAuthType] = useState<"password" | "key">("password");
  const [history, setHistory] = useState<ConnectionHistory[]>([]);
  const [loading, setLoading] = useState(false);
  const [showHistory, setShowHistory] = useState(true);

  // 加载连接历史
  const loadHistory = async () => {
    setHistory(listConnections());
  };

  useEffect(() => {
    if (open) {
      setShowHistory(true);
      loadHistory();
    }
  }, [open]);

  const handleClose = () => {
    form.resetFields();
    setShowHistory(true);
    setAuthType("password");
    onClose();
  };

  // 使用历史记录快速连接
  const useHistory = (conn: ConnectionHistory) => {
    form.setFieldsValue({
      name: conn.name,
      host: conn.host,
      port: conn.port,
      username: conn.username,
      authType: conn.authType,
      privateKeyPath: conn.privateKeyPath || "",
    });
    setAuthType(conn.authType);
    setShowHistory(false);
  };

  // 删除历史记录
  const deleteHistory = async (id: string) => {
    try {
      removeConnection(id);
      await loadHistory();
      message.success("已删除");
    } catch (e) {
      message.error("删除失败");
    }
  };

  // 提交连接
  const handleConnect = async () => {
    try {
      const values = await form.validateFields();
      setLoading(true);

      const config: SSHConfig = {
        host: values.host,
        port: values.port || 22,
        username: values.username,
        password: values.authType === "password" ? values.password : undefined,
        authType: values.authType,
        privateKeyPath:
          values.authType === "key" ? values.privateKeyPath : undefined,
        name: values.name || `${values.username}@${values.host}`,
      };

      onConnect(config);
      form.resetFields();
      setShowHistory(true);
      setAuthType("password");
    } catch (e) {
      // 表单验证失败
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title={
        <span>
          <CloudOutlined
            style={{ marginRight: 8, color: "var(--color-primary)" }}
          />
          SSH 远程连接
        </span>
      }
      open={open}
      onCancel={handleClose}
      footer={null}
      width={520}
      className="ssh-connection-modal"
    >
      {showHistory && history.length > 0 ? (
        <div className="ssh-history-section">
          <div className="ssh-history-header">
            <span>
              <HistoryOutlined /> 连接历史
            </span>
            <Button
              type="link"
              size="small"
              onClick={() => setShowHistory(false)}
            >
              新建连接
            </Button>
          </div>
          <List
            className="ssh-history-list"
            dataSource={history}
            size="small"
            renderItem={(item) => (
              <List.Item
                className="ssh-history-item"
                actions={[
                  <Tooltip title="连接" key="connect">
                    <Button
                      type="primary"
                      size="small"
                      onClick={() => {
                        useHistory(item);
                        // 直接连接
                        onConnect({
                          host: item.host,
                          port: item.port,
                          username: item.username,
                          authType: item.authType,
                          password: item.password,
                          privateKeyPath: item.privateKeyPath || undefined,
                          name: item.name,
                        });
                      }}
                    >
                      连接
                    </Button>
                  </Tooltip>,
                  <Popconfirm
                    title="确定删除？"
                    onConfirm={() => deleteHistory(item.id)}
                    key="delete"
                  >
                    <Button
                      type="text"
                      size="small"
                      icon={<DeleteOutlined />}
                      danger
                    />
                  </Popconfirm>,
                ]}
              >
                <List.Item.Meta
                  title={
                    <span>
                      {item.name}
                      <Tag color="blue" style={{ marginLeft: 8, fontSize: 11 }}>
                        {item.username}@{item.host}:{item.port}
                      </Tag>
                    </span>
                  }
                  description={
                    <span
                      style={{
                        fontSize: 12,
                        color: "var(--color-text-secondary)",
                      }}
                    >
                      {item.authType === "password"
                        ? "🔑 密码登录"
                        : "🔐 密钥登录"}
                      {" · "}
                      最近使用:{" "}
                      {new Date(item.lastUsedAt).toLocaleString("zh-CN")}
                    </span>
                  }
                />
              </List.Item>
            )}
          />
        </div>
      ) : (
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            port: 22,
            authType: "password",
          }}
          className="ssh-form"
        >
          <Form.Item label="连接名称" name="name">
            <Input placeholder="可选，如：我的服务器" />
          </Form.Item>

          <div style={{ display: "flex", gap: 12 }}>
            <Form.Item
              label="主机地址"
              name="host"
              rules={[{ required: true, message: "请输入主机地址" }]}
              style={{ flex: 2 }}
            >
              <Input placeholder="如：192.168.1.100 或 example.com" />
            </Form.Item>
            <Form.Item label="端口" name="port" style={{ flex: 1 }}>
              <Input type="number" placeholder="22" />
            </Form.Item>
          </div>

          <Form.Item
            label="用户名"
            name="username"
            rules={[{ required: true, message: "请输入用户名" }]}
          >
            <Input placeholder="如：root" />
          </Form.Item>

          <Form.Item label="认证方式" name="authType">
            <Select
              onChange={(val) => setAuthType(val)}
              options={[
                { value: "password", label: "🔑 密码登录" },
                { value: "key", label: "🔐 密钥登录" },
              ]}
            />
          </Form.Item>

          {authType === "password" ? (
            <Form.Item
              label="密码"
              name="password"
              rules={[{ required: true, message: "请输入密码" }]}
            >
              <Input.Password placeholder="输入 SSH 密码" />
            </Form.Item>
          ) : (
            <Form.Item
              label="私钥路径"
              name="privateKeyPath"
              rules={[{ required: true, message: "请输入私钥文件路径" }]}
            >
              <Input placeholder="如：~/.ssh/id_rsa" />
            </Form.Item>
          )}

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              marginTop: 8,
            }}
          >
            {history.length > 0 && (
              <Button onClick={() => setShowHistory(true)}>查看历史</Button>
            )}
            <div style={{ flex: 1 }} />
            <Button onClick={handleClose} style={{ marginRight: 8 }}>
              取消
            </Button>
            <Button type="primary" loading={loading} onClick={handleConnect}>
              连接
            </Button>
          </div>
        </Form>
      )}
    </Modal>
  );
};

export default SSHConnectionDialog;
export type { ConnectionHistory };
